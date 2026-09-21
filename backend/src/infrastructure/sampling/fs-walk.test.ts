import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import { walkEligibleFiles } from "./fs-walk";

const tempDirs: string[] = [];

async function makeRepo(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ecqs-fs-walk-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe("walkEligibleFiles", () => {
  it("finds source files and skips excluded directories", async () => {
    const repo = await makeRepo();
    await fs.mkdir(path.join(repo, "src"), { recursive: true });
    await fs.writeFile(path.join(repo, "src", "index.ts"), "export const x = 1;");
    await fs.mkdir(path.join(repo, "node_modules", "dep"), { recursive: true });
    await fs.writeFile(path.join(repo, "node_modules", "dep", "index.js"), "module.exports = {};");

    const files = await walkEligibleFiles(repo);

    expect(files.map((f) => f.path)).toEqual(["src/index.ts"]);
    expect(files[0]!.language).toBe("typescript");
    expect(files[0]!.isEntryPointCandidate).toBe(true);
  });

  it("excludes test files by default", async () => {
    const repo = await makeRepo();
    await fs.writeFile(path.join(repo, "foo.ts"), "export const x = 1;");
    await fs.writeFile(path.join(repo, "foo.test.ts"), "test();");

    const files = await walkEligibleFiles(repo);

    expect(files.map((f) => f.path)).toEqual(["foo.ts"]);
  });

  it("can include test files when asked", async () => {
    const repo = await makeRepo();
    await fs.writeFile(path.join(repo, "foo.test.ts"), "test();");

    const files = await walkEligibleFiles(repo, { excludeTests: false });

    expect(files.map((f) => f.path)).toEqual(["foo.test.ts"]);
  });

  it("skips files with no recognized language", async () => {
    const repo = await makeRepo();
    await fs.writeFile(path.join(repo, "README.md"), "# hello");

    const files = await walkEligibleFiles(repo);

    expect(files).toEqual([]);
  });
});
