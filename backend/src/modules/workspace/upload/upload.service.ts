import { randomUUID } from "node:crypto";
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { s3Client } from "@infra/storage/s3";
import { MAX_SOURCE_BYTES, MAX_ZIP_BYTES, decodeSourceText, listZip, readZipFiles } from "./zip-extract";
import type { InspectedUpload, PresignUploadInput, PresignedUpload, ReadUploadResult, UploadKind } from "./upload.types";

const UPLOAD_PREFIX = "workspace-uploads";
const PRESIGN_TTL_SECONDS = 300;

export class StorageNotConfiguredError extends Error {
  constructor() {
    super("File storage isn't configured (S3_BUCKET is not set)");
  }
}

export class UploadRejectedError extends Error {
  constructor(message: string, readonly status: 400 | 413 = 400) {
    super(message);
  }
}

export class UploadNotFoundError extends Error {
  constructor() {
    super("Upload not found - it may not have finished uploading, or it has expired");
  }
}

function bucketName(): string {
  const bucket = process.env.S3_BUCKET;
  if (!bucket) throw new StorageNotConfiguredError();
  return bucket;
}

export function uploadKind(filename: string): UploadKind {
  return filename.toLowerCase().endsWith(".zip") ? "zip" : "file";
}

const maxBytesFor = (kind: UploadKind) => (kind === "zip" ? MAX_ZIP_BYTES : MAX_SOURCE_BYTES);

// Object keys are `<prefix>/<userId>/<uuid>/<name>` - the filename is reduced to
// a safe basename so it can't alter the key's structure.
export function sanitizeFilename(filename: string): string {
  const base = filename.replace(/\\/g, "/").split("/").pop() ?? "";
  const cleaned = base.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "").slice(0, 120);
  return cleaned || "upload";
}

function ownedPrefix(userId: string): string {
  return `${UPLOAD_PREFIX}/${userId}/`;
}

// A caller may only open objects under their own prefix - the key comes back
// from the client, so it is never trusted on its own.
function assertOwnedKey(userId: string, key: string): void {
  if (!key.startsWith(ownedPrefix(userId)) || key.includes("..")) throw new UploadNotFoundError();
}

// Step 1: hand the browser a short-lived URL to PUT the file straight to S3, so
// the bytes never pass through this server. The size is checked here and again
// (authoritatively) from S3's own metadata when the upload is opened.
export async function createUploadUrl(userId: string, input: PresignUploadInput): Promise<PresignedUpload> {
  const kind = uploadKind(input.filename);
  const maxBytes = maxBytesFor(kind);
  if (input.size > maxBytes) {
    throw new UploadRejectedError(`${kind === "zip" ? "ZIP archives" : "Source files"} can be at most ${maxBytes / 1000} KB`, 413);
  }

  const key = `${ownedPrefix(userId)}${randomUUID()}/${sanitizeFilename(input.filename)}`;
  const contentType = kind === "zip" ? "application/zip" : "text/plain";

  const url = await getSignedUrl(
    s3Client,
    new PutObjectCommand({ Bucket: bucketName(), Key: key, ContentType: contentType, ContentLength: input.size }),
    { expiresIn: PRESIGN_TTL_SECONDS }
  );

  return { key, url, method: "PUT", headers: { "Content-Type": contentType }, expiresInSeconds: PRESIGN_TTL_SECONDS, kind, maxBytes };
}

function isMissingObject(err: unknown): boolean {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e?.name === "NotFound" || e?.name === "NoSuchKey" || e?.$metadata?.httpStatusCode === 404;
}

// Fetches the uploaded object after verifying ownership and size from S3's own
// metadata - the client-declared size at presign time is not trusted.
async function fetchUpload(userId: string, key: string): Promise<{ kind: UploadKind; bytes: Uint8Array; filename: string }> {
  assertOwnedKey(userId, key);
  const Bucket = bucketName();
  const kind = uploadKind(key);

  try {
    const head = await s3Client.send(new HeadObjectCommand({ Bucket, Key: key }));
    if ((head.ContentLength ?? 0) > maxBytesFor(kind)) {
      await s3Client.send(new DeleteObjectCommand({ Bucket, Key: key })).catch(() => undefined);
      throw new UploadRejectedError(`The uploaded file is larger than the ${maxBytesFor(kind) / 1000} KB limit`, 413);
    }

    const object = await s3Client.send(new GetObjectCommand({ Bucket, Key: key }));
    if (!object.Body) throw new UploadNotFoundError();
    return { kind, bytes: await object.Body.transformToByteArray(), filename: key.split("/").pop() ?? "upload" };
  } catch (err) {
    if (isMissingObject(err)) throw new UploadNotFoundError();
    throw err;
  }
}

// Step 2: open the uploaded object. A single file comes back with its content;
// a ZIP comes back as a listing (nothing inflated) to pick files from.
export async function inspectUpload(userId: string, key: string): Promise<InspectedUpload> {
  const { kind, bytes, filename } = await fetchUpload(userId, key);

  if (kind === "file") {
    return { kind, files: [{ path: filename, size: bytes.length, content: decodeSourceText(bytes, filename) }], skipped: [], truncated: false };
  }
  return { kind, ...listZip(bytes) };
}

// Step 3 (ZIPs): read the chosen entries' text.
export async function readUpload(userId: string, key: string, paths: string[] = []): Promise<ReadUploadResult> {
  const { kind, bytes, filename } = await fetchUpload(userId, key);

  if (kind === "file") return { files: [{ path: filename, content: decodeSourceText(bytes, filename) }] };
  if (paths.length === 0) throw new UploadRejectedError("Choose at least one file from the ZIP");
  return { files: readZipFiles(bytes, paths) };
}
