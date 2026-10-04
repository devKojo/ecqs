import { describe, expect, it } from "vitest";
import { zipSync, strToU8 } from "fflate";
import {
  InvalidZipError,
  MAX_SOURCE_BYTES,
  NotTextError,
  ZipEntryNotFoundError,
  decodeSourceText,
  listZip,
  normalizeZipPath,
  readZipFiles,
} from "./zip-extract";

const zip = (entries: Record<string, string | Uint8Array>) =>
  zipSync(Object.fromEntries(Object.entries(entries).map(([name, data]) => [name, typeof data === "string" ? strToU8(data) : data])));

describe("normalizeZipPath", () => {
  it("drops traversal, absolute and empty segments", () => {
    expect(normalizeZipPath("../../etc/passwd")).toBe("etc/passwd");
    expect(normalizeZipPath("/abs/path.js")).toBe("abs/path.js");
    expect(normalizeZipPath("a\\b\\c.py")).toBe("a/b/c.py");
    expect(normalizeZipPath("./a//b.js")).toBe("a/b.js");
  });
});

describe("listZip", () => {
  it("lists text/source files and skips binaries, junk folders and oversized files", () => {
    const listing = listZip(
      zip({
        "src/app.js": "console.log(1)",
        "src/util.py": "print(1)",
        "Dockerfile": "FROM node",
        "logo.png": new Uint8Array([137, 80, 78, 71, 0, 1, 2]),
        "__MACOSX/._app.js": "junk",
        "node_modules/x/index.js": "junk",
        "big.js": "x".repeat(MAX_SOURCE_BYTES + 1),
      })
    );

    expect(listing.files.map((f) => f.path)).toEqual(["Dockerfile", "src/app.js", "src/util.py"]);
    expect(listing.skipped).toEqual(
      expect.arrayContaining([
        { path: "logo.png", reason: "Unsupported file type" },
        { path: "big.js", reason: expect.stringContaining("Larger than") },
      ])
    );
    expect(listing.skipped.some((s) => s.path.includes("__MACOSX") || s.path.includes("node_modules"))).toBe(false);
    expect(listing.truncated).toBe(false);
  });

  it("rejects something that isn't a ZIP", () => {
    expect(() => listZip(strToU8("definitely not a zip"))).toThrow(InvalidZipError);
  });
});

describe("readZipFiles", () => {
  const archive = zip({ "a.js": "const a = 1;", "dir/b.py": "b = 2", "c.txt": "binary\u0000here" });

  it("returns only the requested files' text", () => {
    expect(readZipFiles(archive, ["dir/b.py", "a.js"])).toEqual([
      { path: "dir/b.py", content: "b = 2" },
      { path: "a.js", content: "const a = 1;" },
    ]);
  });

  it("fails clearly for an entry that isn't in the archive", () => {
    expect(() => readZipFiles(archive, ["missing.js"])).toThrow(ZipEntryNotFoundError);
  });

  it("refuses a file containing NUL bytes", () => {
    expect(() => readZipFiles(archive, ["c.txt"])).toThrow(NotTextError);
  });
});

describe("decodeSourceText", () => {
  it("strips a UTF-8 BOM", () => {
    expect(decodeSourceText(new Uint8Array([0xef, 0xbb, 0xbf, 104, 105]), "a.txt")).toBe("hi");
  });

  it("rejects invalid UTF-8 and oversized input", () => {
    expect(() => decodeSourceText(new Uint8Array([0xff, 0xfe, 0xfd]), "a.txt")).toThrow(NotTextError);
    expect(() => decodeSourceText(new Uint8Array(MAX_SOURCE_BYTES + 1).fill(97), "a.txt")).toThrow(NotTextError);
  });
});
