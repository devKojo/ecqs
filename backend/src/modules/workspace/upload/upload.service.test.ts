import { beforeEach, describe, expect, it, vi } from "vitest";
import { zipSync, strToU8 } from "fflate";

const send = vi.fn();
const getSignedUrl = vi.fn();

vi.mock("@infra/storage/s3", () => ({ s3Client: { send: (...args: unknown[]) => send(...args) } }));
vi.mock("@aws-sdk/s3-request-presigner", () => ({ getSignedUrl: (...args: unknown[]) => getSignedUrl(...args) }));

import { StorageNotConfiguredError, UploadNotFoundError, UploadRejectedError, createUploadUrl, inspectUpload, readUpload, sanitizeFilename, uploadKind } from "./upload.service";

const USER = "user-1";
const objectBody = (bytes: Uint8Array) => ({ Body: { transformToByteArray: async () => bytes } });

beforeEach(() => {
  send.mockReset();
  getSignedUrl.mockReset().mockResolvedValue("https://s3.example/presigned");
  process.env.S3_BUCKET = "test-bucket";
});

describe("helpers", () => {
  it("detects zips by extension and reduces filenames to a safe basename", () => {
    expect(uploadKind("Project.ZIP")).toBe("zip");
    expect(uploadKind("main.py")).toBe("file");
    expect(sanitizeFilename("../../etc/pass wd?.js")).toBe("pass_wd_.js");
    expect(sanitizeFilename("....")).toBe("upload");
  });
});

describe("createUploadUrl", () => {
  it("returns a presigned PUT scoped to the user's prefix", async () => {
    const result = await createUploadUrl(USER, { filename: "app.js", size: 1000 });

    expect(result.url).toBe("https://s3.example/presigned");
    expect(result.method).toBe("PUT");
    expect(result.kind).toBe("file");
    expect(result.headers).toEqual({ "Content-Type": "text/plain" });
    expect(result.key).toMatch(new RegExp(`^workspace-uploads/${USER}/[0-9a-f-]{36}/app\\.js$`));
    expect(getSignedUrl).toHaveBeenCalledTimes(1);
  });

  it("uses the zip content type and a larger limit for archives", async () => {
    const result = await createUploadUrl(USER, { filename: "src.zip", size: 5_000_000 });
    expect(result.kind).toBe("zip");
    expect(result.headers["Content-Type"]).toBe("application/zip");
  });

  it("rejects files over the limit before signing anything", async () => {
    await expect(createUploadUrl(USER, { filename: "huge.js", size: 5_000_000 })).rejects.toMatchObject({ status: 413 });
    expect(getSignedUrl).not.toHaveBeenCalled();
  });

  it("fails clearly when S3_BUCKET isn't configured", async () => {
    delete process.env.S3_BUCKET;
    await expect(createUploadUrl(USER, { filename: "a.js", size: 10 })).rejects.toBeInstanceOf(StorageNotConfiguredError);
  });
});

describe("inspectUpload / readUpload", () => {
  const keyFor = (name: string) => `workspace-uploads/${USER}/abc/${name}`;

  it("never opens another user's object", async () => {
    await expect(inspectUpload(USER, "workspace-uploads/someone-else/abc/a.js")).rejects.toBeInstanceOf(UploadNotFoundError);
    await expect(inspectUpload(USER, `workspace-uploads/${USER}/../other/a.js`)).rejects.toBeInstanceOf(UploadNotFoundError);
    expect(send).not.toHaveBeenCalled();
  });

  it("returns a single file's content", async () => {
    send.mockResolvedValueOnce({ ContentLength: 12 }).mockResolvedValueOnce(objectBody(strToU8("print('hi')")));
    const result = await inspectUpload(USER, keyFor("a.py"));
    expect(result).toMatchObject({ kind: "file", files: [{ path: "a.py", content: "print('hi')" }] });
  });

  it("returns only a listing for a ZIP, then the chosen files' text", async () => {
    const archive = zipSync({ "a.js": strToU8("one"), "b.py": strToU8("two") });
    send.mockResolvedValue(undefined);
    send.mockResolvedValueOnce({ ContentLength: archive.length }).mockResolvedValueOnce(objectBody(archive));

    const listing = await inspectUpload(USER, keyFor("src.zip"));
    expect(listing.kind).toBe("zip");
    expect(listing.files).toEqual([
      { path: "a.js", size: 3 },
      { path: "b.py", size: 3 },
    ]);

    send.mockReset().mockResolvedValueOnce({ ContentLength: archive.length }).mockResolvedValueOnce(objectBody(archive));
    expect(await readUpload(USER, keyFor("src.zip"), ["b.py"])).toEqual({ files: [{ path: "b.py", content: "two" }] });
  });

  it("requires file choices when reading a ZIP", async () => {
    const archive = zipSync({ "a.js": strToU8("one") });
    send.mockResolvedValueOnce({ ContentLength: archive.length }).mockResolvedValueOnce(objectBody(archive));
    await expect(readUpload(USER, keyFor("src.zip"), [])).rejects.toBeInstanceOf(UploadRejectedError);
  });

  it("deletes and rejects an object whose real size exceeds the limit", async () => {
    send.mockResolvedValueOnce({ ContentLength: 9_000_000 }).mockResolvedValueOnce({});
    await expect(inspectUpload(USER, keyFor("a.js"))).rejects.toMatchObject({ status: 413 });
    expect(send).toHaveBeenCalledTimes(2); // head, then delete
  });

  it("maps a missing object to UploadNotFoundError", async () => {
    send.mockRejectedValueOnce(Object.assign(new Error("nope"), { name: "NotFound" }));
    await expect(inspectUpload(USER, keyFor("a.js"))).rejects.toBeInstanceOf(UploadNotFoundError);
  });
});
