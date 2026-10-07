import { beforeEach, describe, expect, it, vi } from "vitest";
import { zipSync, strToU8 } from "fflate";

const send = vi.fn();

vi.mock("@infra/storage/s3", () => ({ s3Client: { send: (...args: unknown[]) => send(...args) } }));

import {
  StorageNotConfiguredError,
  StorageUnavailableError,
  UploadNotFoundError,
  UploadRejectedError,
  readUpload,
  sanitizeFilename,
  storeUpload,
  uploadKind,
} from "./upload.service";

const USER = "user-1";
const file = (originalname: string, content: string | Uint8Array) => ({ originalname, buffer: Buffer.from(typeof content === "string" ? strToU8(content) : content) });
const objectBody = (bytes: Uint8Array, extra: Record<string, unknown> = {}) => ({ Body: { transformToByteArray: async () => bytes }, ContentLength: bytes.length, ...extra });
const putInput = () => (send.mock.calls[0]![0] as { input: Record<string, unknown> }).input;

beforeEach(() => {
  send.mockReset().mockResolvedValue({});
  process.env.S3_BUCKET = "test-bucket";
  delete process.env.S3_ROOT;
});

describe("helpers", () => {
  it("detects zips by extension and reduces filenames to a safe basename", () => {
    expect(uploadKind("Project.ZIP")).toBe("zip");
    expect(uploadKind("main.py")).toBe("file");
    expect(sanitizeFilename("../../etc/pass wd?.js")).toBe("pass_wd_.js");
    expect(sanitizeFilename("....")).toBe("upload");
  });
});

describe("storeUpload", () => {
  it("stores a source file in S3 under a UUID key in the user's prefix, with no ACL", async () => {
    const result = await storeUpload(USER, file("my app.js", "const a = 1;"));

    expect(result).toMatchObject({ kind: "file", files: [{ path: "my app.js", size: 12, content: "const a = 1;" }], skipped: [], truncated: false });
    expect(result.key).toMatch(new RegExp(`^workspace-uploads/${USER}/[0-9a-f-]{36}\\.js$`));

    expect(send).toHaveBeenCalledTimes(1);
    const input = putInput();
    expect(input).toMatchObject({ Bucket: "test-bucket", Key: result.key, ContentType: "text/plain; charset=utf-8", Metadata: { originalname: "my_app.js" } });
    expect(input).not.toHaveProperty("ACL");
  });

  it("never lets the client's filename shape the key", async () => {
    const result = await storeUpload(USER, file("../../../etc/passwd.py", "x = 1"));
    expect(result.key.startsWith(`workspace-uploads/${USER}/`)).toBe(true);
    expect(result.key).not.toContain("..");
    expect(result.key).not.toContain("passwd");
  });

  it("honours the optional S3_ROOT prefix", async () => {
    process.env.S3_ROOT = "/ecqs-dev/";
    const result = await storeUpload(USER, file("a.js", "1"));
    expect(result.key.startsWith(`ecqs-dev/workspace-uploads/${USER}/`)).toBe(true);
  });

  it("lists a ZIP (without opening its files) and stores it as .zip", async () => {
    const archive = zipSync({ "a.js": strToU8("one"), "b.py": strToU8("two"), "logo.png": new Uint8Array([0, 1, 2]) });
    const result = await storeUpload(USER, file("src.zip", archive));

    expect(result.kind).toBe("zip");
    expect(result.key).toMatch(/\.zip$/);
    expect(result.files).toEqual([
      { path: "a.js", size: 3 },
      { path: "b.py", size: 3 },
    ]);
    expect(result.skipped).toEqual([{ path: "logo.png", reason: "Unsupported file type" }]);
    expect(putInput().ContentType).toBe("application/zip");
  });

  it.each([
    ["an empty file", file("a.js", ""), 400],
    ["an oversized source file", file("big.js", "x".repeat(200_001)), 413],
    ["a binary file", file("a.js", new Uint8Array([104, 0, 105])), undefined],
    ["something that isn't a ZIP", file("fake.zip", "not a zip at all"), undefined],
    ["a ZIP with no supported files", file("empty.zip", zipSync({ "logo.png": new Uint8Array([1, 2, 3]) })), 400],
  ])("rejects %s without writing anything to S3", async (_label, upload, status) => {
    await expect(storeUpload(USER, upload)).rejects.toThrow();
    if (status) await expect(storeUpload(USER, upload)).rejects.toMatchObject({ status });
    expect(send).not.toHaveBeenCalled();
  });

  it("fails clearly when S3_BUCKET isn't configured", async () => {
    delete process.env.S3_BUCKET;
    await expect(storeUpload(USER, file("a.js", "1"))).rejects.toBeInstanceOf(StorageNotConfiguredError);
    expect(send).not.toHaveBeenCalled();
  });

  it("reports an S3 failure as a 502 with an actionable message instead of a generic error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    send.mockRejectedValueOnce(Object.assign(new Error("denied"), { name: "AccessDenied", $metadata: { httpStatusCode: 403 } }));
    await expect(storeUpload(USER, file("a.js", "1"))).rejects.toMatchObject({ status: 502, message: expect.stringContaining("IAM") });

    send.mockRejectedValueOnce(new Error("socket hang up"));
    const err = await storeUpload(USER, file("a.js", "1")).catch((e) => e);
    expect(err).toBeInstanceOf(StorageUnavailableError);
    expect(err.message).toContain("Please try again");
  });
});

describe("readUpload", () => {
  const keyFor = (name: string) => `workspace-uploads/${USER}/abc/${name}`;

  it("never opens another user's object", async () => {
    await expect(readUpload(USER, "workspace-uploads/someone-else/abc.zip", ["a.js"])).rejects.toBeInstanceOf(UploadNotFoundError);
    await expect(readUpload(USER, `workspace-uploads/${USER}/../other/a.zip`, ["a.js"])).rejects.toBeInstanceOf(UploadNotFoundError);
    expect(send).not.toHaveBeenCalled();
  });

  it("reads only the chosen entries out of a stored ZIP", async () => {
    const archive = zipSync({ "a.js": strToU8("one"), "b.py": strToU8("two") });
    send.mockResolvedValueOnce(objectBody(archive));
    expect(await readUpload(USER, keyFor("src.zip"), ["b.py"])).toEqual({ files: [{ path: "b.py", content: "two" }] });
  });

  it("requires file choices when reading a ZIP", async () => {
    send.mockResolvedValueOnce(objectBody(zipSync({ "a.js": strToU8("one") })));
    await expect(readUpload(USER, keyFor("src.zip"), [])).rejects.toBeInstanceOf(UploadRejectedError);
  });

  it("returns a single file with its original name from the object metadata", async () => {
    send.mockResolvedValueOnce(objectBody(strToU8("print(1)"), { Metadata: { originalname: "script.py" } }));
    expect(await readUpload(USER, keyFor("uuid.py"))).toEqual({ files: [{ path: "script.py", content: "print(1)" }] });
  });

  it("rejects an object larger than the limit before reading it", async () => {
    send.mockResolvedValueOnce(objectBody(new Uint8Array(1), { ContentLength: 50_000_000 }));
    await expect(readUpload(USER, keyFor("src.zip"), ["a.js"])).rejects.toMatchObject({ status: 413 });
  });

  it("maps a missing object to UploadNotFoundError and other S3 errors to a 502", async () => {
    send.mockRejectedValueOnce(Object.assign(new Error("nope"), { name: "NoSuchKey" }));
    await expect(readUpload(USER, keyFor("src.zip"), ["a.js"])).rejects.toBeInstanceOf(UploadNotFoundError);

    vi.spyOn(console, "error").mockImplementation(() => undefined);
    send.mockRejectedValueOnce(new Error("boom"));
    await expect(readUpload(USER, keyFor("src.zip"), ["a.js"])).rejects.toMatchObject({ status: 502 });
  });
});
