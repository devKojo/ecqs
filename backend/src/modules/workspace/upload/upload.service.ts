import { randomUUID } from "node:crypto";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { s3Client } from "@infra/storage/s3";
import { MAX_SOURCE_BYTES, MAX_ZIP_BYTES, decodeSourceText, formatLimit, listZip, readZipFiles } from "./zip-extract";
import type { ReadUploadResult, StoredUpload, UploadKind } from "./upload.types";

// Uploads are proxied through the API: the browser sends the file here and the
// server writes it to S3, so the bucket needs no CORS rule and no public access.
// Objects are named by UUID (never the client's filename) under a per-user prefix:
//   [<S3_ROOT>/]workspace-uploads/<userId>/<uuid>.<ext>
// The original (sanitised) filename is kept in the object's metadata.
const UPLOAD_PREFIX = "workspace-uploads";

export class StorageNotConfiguredError extends Error {
  constructor() {
    super("File storage isn't configured (S3_BUCKET is not set)");
  }
}

// S3 refused or couldn't be reached. `status` is 502 (bad gateway), never a 500, so
// the client can tell "storage is unhappy" from "the server is broken".
export class StorageUnavailableError extends Error {
  readonly status = 502;
  constructor(message: string) {
    super(message);
  }
}

export class UploadRejectedError extends Error {
  constructor(message: string, readonly status: 400 | 413 = 400) {
    super(message);
  }
}

export class UploadNotFoundError extends Error {
  constructor() {
    super("Upload not found - it may have expired, or it isn't yours");
  }
}

function bucketName(): string {
  const bucket = process.env.S3_BUCKET;
  if (!bucket) throw new StorageNotConfiguredError();
  return bucket;
}

// Optional key prefix so several environments/apps can share one bucket.
function rootPrefix(): string {
  const root = (process.env.S3_ROOT ?? "").replace(/^\/+|\/+$/g, "");
  return root ? `${root}/` : "";
}

function ownedPrefix(userId: string): string {
  return `${rootPrefix()}${UPLOAD_PREFIX}/${userId}/`;
}

export function uploadKind(filename: string): UploadKind {
  return filename.toLowerCase().endsWith(".zip") ? "zip" : "file";
}

export const maxBytesFor = (kind: UploadKind) => (kind === "zip" ? MAX_ZIP_BYTES : MAX_SOURCE_BYTES);

// Reduces a client filename to a safe basename (used for the metadata and the
// extension only - it never forms part of the object key's structure).
export function sanitizeFilename(filename: string): string {
  const base = filename.replace(/\\/g, "/").split("/").pop() ?? "";
  const cleaned = base.replace(/[^A-Za-z0-9._-]/g, "_").replace(/^\.+/, "").slice(0, 120);
  return cleaned || "upload";
}

function extensionFor(kind: UploadKind, safeName: string): string {
  if (kind === "zip") return "zip";
  const match = /\.([A-Za-z0-9]{1,10})$/.exec(safeName);
  return match ? match[1]!.toLowerCase() : "txt";
}

function describeStorageFailure(err: unknown): string {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  if (e?.name === "AccessDenied" || e?.$metadata?.httpStatusCode === 403) {
    return "The server isn't allowed to write to the storage bucket. Check the IAM permissions (s3:PutObject).";
  }
  if (e?.name === "NoSuchBucket") return "The storage bucket doesn't exist. Check S3_BUCKET.";
  if (e?.name === "TimeoutError" || e?.name === "RequestTimeout") return "Storage took too long to respond. Please try again.";
  return "Couldn't store the file in S3. Please try again.";
}

interface IncomingFile {
  originalname: string;
  buffer: Buffer;
}

// Validates the file (size, UTF-8 text / readable ZIP) BEFORE anything is written, so
// rejected files never reach the bucket, then stores it in S3 and returns what the
// editors need: a single file's text, or a ZIP's file listing to choose from.
export async function storeUpload(userId: string, file: IncomingFile): Promise<StoredUpload> {
  const kind = uploadKind(file.originalname);
  const maxBytes = maxBytesFor(kind);
  if (file.buffer.length === 0) throw new UploadRejectedError("The file is empty");
  if (file.buffer.length > maxBytes) {
    throw new UploadRejectedError(
      `${kind === "zip" ? "ZIP archives" : "Source files"} can be at most ${formatLimit(maxBytes)}. Please choose a smaller file.`,
      kind === "zip" ? 413 : 400
    );
  }

  const safeName = sanitizeFilename(file.originalname);
  // Shown back to the user as-is; only the stored metadata/extension use the sanitised form.
  const displayName = (file.originalname.replace(/\\/g, "/").split("/").pop() ?? safeName).slice(0, 255) || safeName;
  let result: Omit<StoredUpload, "key">;
  if (kind === "file") {
    result = { kind, files: [{ path: displayName, size: file.buffer.length, content: decodeSourceText(file.buffer, displayName) }], skipped: [], truncated: false };
  } else {
    const listing = listZip(file.buffer);
    if (listing.files.length === 0) {
      throw new UploadRejectedError(
        listing.skipped.length ? `No supported source files found in the ZIP (${listing.skipped.length} skipped).` : "The ZIP contains no files."
      );
    }
    result = { kind, ...listing };
  }

  const Bucket = bucketName();
  const key = `${ownedPrefix(userId)}${randomUUID()}.${extensionFor(kind, safeName)}`;

  try {
    // No ACL/visibility argument: modern buckets disable ACLs, and these objects are private.
    await s3Client.send(
      new PutObjectCommand({
        Bucket,
        Key: key,
        Body: file.buffer,
        ContentType: kind === "zip" ? "application/zip" : "text/plain; charset=utf-8",
        Metadata: { originalname: safeName },
      })
    );
  } catch (err) {
    console.error("Workspace upload: S3 PutObject failed", err);
    throw new StorageUnavailableError(describeStorageFailure(err));
  }

  return { key, ...result };
}

function isMissingObject(err: unknown): boolean {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e?.name === "NotFound" || e?.name === "NoSuchKey" || e?.$metadata?.httpStatusCode === 404;
}

// A caller may only open objects under their own prefix - the key comes back from the
// client, so it is never trusted on its own.
function assertOwnedKey(userId: string, key: string): void {
  if (!key.startsWith(ownedPrefix(userId)) || key.includes("..")) throw new UploadNotFoundError();
}

// Opens the entries chosen from a previously uploaded ZIP (or re-reads a single file).
export async function readUpload(userId: string, key: string, paths: string[] = []): Promise<ReadUploadResult> {
  assertOwnedKey(userId, key);
  const kind = uploadKind(key);
  const Bucket = bucketName();

  let bytes: Uint8Array;
  let originalName: string | undefined;
  try {
    const object = await s3Client.send(new GetObjectCommand({ Bucket, Key: key }));
    if (!object.Body) throw new UploadNotFoundError();
    if ((object.ContentLength ?? 0) > maxBytesFor(kind)) throw new UploadRejectedError("The stored file is larger than the allowed limit", 413);
    bytes = await object.Body.transformToByteArray();
    originalName = object.Metadata?.originalname;
  } catch (err) {
    if (err instanceof UploadNotFoundError || err instanceof UploadRejectedError) throw err;
    if (isMissingObject(err)) throw new UploadNotFoundError();
    console.error("Workspace upload: S3 GetObject failed", err);
    throw new StorageUnavailableError("Couldn't read the file back from S3. Please try again.");
  }

  if (kind === "file") {
    const name = originalName ?? key.split("/").pop() ?? "upload";
    return { files: [{ path: name, content: decodeSourceText(bytes, name) }] };
  }
  if (paths.length === 0) throw new UploadRejectedError("Choose at least one file from the ZIP");
  return { files: readZipFiles(bytes, paths) };
}
