import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import { sampleRepository } from "./repo-sampler";

const tempDirs: string[] = [];

async function makeRepo(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ecqs-repo-sampler-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  // maxRetries/retryDelay ride out the occasional Windows ENOTEMPTY/EBUSY
  // race when many small files are created and deleted in quick succession
  // under parallel test load.
  await Promise.all(
    tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }))
  );
});

async function writeManyFiles(repo: string, dirs: string[], filesPerDir: number): Promise<void> {
  for (const dir of dirs) {
    await fs.mkdir(path.join(repo, dir), { recursive: true });
    for (let i = 0; i < filesPerDir; i++) {
      await fs.writeFile(path.join(repo, dir, `file${i}.ts`), `export const v${i} = ${i};\n`);
    }
  }
}

describe("sampleRepository", () => {
  it("analyzes every file when the repo is small (<=40 eligible files)", async () => {
    const repo = await makeRepo();
    await writeManyFiles(repo, ["src"], 10);

    const result = await sampleRepository({ repoRoot: repo, commitSha: "commit1" });

    expect(result.coverage.samplingMethod).toBe("full");
    expect(result.coverage.samplingTier).toBe("full");
    expect(result.coverage.sampledFiles).toBe(10);
    expect(result.coverage.fileCoveragePercent).toBe(100);
  });

  it("does not let one directory dominate the sample (the /admin/* starvation case)", { timeout: 30000 }, async () => {
    const repo = await makeRepo();
    // one directory alone bigger than the whole 40-file budget (would fill
    // an alphabetical head -n 40 entirely) plus several small sibling
    // directories that must still get picked.
    await writeManyFiles(repo, ["admin"], 60);
    await writeManyFiles(repo, ["auth", "payments", "orders", "services"], 5);

    const result = await sampleRepository({ repoRoot: repo, commitSha: "commit1" });

    const sampledDirs = new Set(result.files.map((f) => f.path.split("/")[0]));
    expect(sampledDirs.has("auth")).toBe(true);
    expect(sampledDirs.has("payments")).toBe(true);
    expect(sampledDirs.has("orders")).toBe(true);
    expect(sampledDirs.has("services")).toBe(true);
  });

  it("is reproducible: same commit + same version selects the same files", { timeout: 30000 }, async () => {
    const repo = await makeRepo();
    await writeManyFiles(repo, ["a", "b", "c", "d", "e", "f"], 20);

    const first = await sampleRepository({ repoRoot: repo, commitSha: "fixed-commit" });
    const second = await sampleRepository({ repoRoot: repo, commitSha: "fixed-commit" });

    expect(first.coverage.sampleManifest).toEqual(second.coverage.sampleManifest);
    expect(first.coverage.samplingSeed).toBe(second.coverage.samplingSeed);
  });

  it("selects a different sample for a different commit", { timeout: 30000 }, async () => {
    const repo = await makeRepo();
    await writeManyFiles(repo, ["a", "b", "c", "d", "e", "f"], 20);

    const first = await sampleRepository({ repoRoot: repo, commitSha: "commit-a" });
    const second = await sampleRepository({ repoRoot: repo, commitSha: "commit-b" });

    expect(first.coverage.samplingSeed).not.toBe(second.coverage.samplingSeed);
  });

  it("reports realistic coverage metadata for a large repo", { timeout: 30000 }, async () => {
    const repo = await makeRepo();
    await writeManyFiles(repo, Array.from({ length: 10 }, (_, i) => `dir${i}`), 25);

    const result = await sampleRepository({ repoRoot: repo, commitSha: "commit1" });

    expect(result.coverage.totalFiles).toBe(250);
    expect(result.coverage.sampledFiles).toBeLessThanOrEqual(60);
    expect(result.coverage.samplingMethod).toBe("stratified-hotspot");
    expect(result.coverage.fileCoveragePercent).toBeGreaterThan(0);
    expect(result.coverage.fileCoveragePercent).toBeLessThan(100);
  });
});
