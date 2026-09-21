import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import { findManifestFiles, buildRepoWideDependencyGraph } from "./repo-wide-scan";
import { walkEligibleFiles } from "./fs-walk";

const tempDirs: string[] = [];

async function makeRepo(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ecqs-repo-wide-scan-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })));
});

describe("findManifestFiles", () => {
  it("finds manifests anywhere in the repo tree, not just a sampled subset", async () => {
    const repo = await makeRepo();
    await fs.writeFile(path.join(repo, "package.json"), "{}");
    await fs.mkdir(path.join(repo, "services", "api"), { recursive: true });
    await fs.writeFile(path.join(repo, "services", "api", "requirements.txt"), "flask==2.0.0\n");
    await fs.mkdir(path.join(repo, "node_modules", "dep"), { recursive: true });
    await fs.writeFile(path.join(repo, "node_modules", "dep", "package.json"), "{}");

    const manifests = await findManifestFiles(repo);

    expect(manifests.map((m) => m.path).sort()).toEqual(["package.json", "services/api/requirements.txt"]);
  });
});

describe("buildRepoWideDependencyGraph", () => {
  it("detects a circular dependency across the full repo tree", async () => {
    const repo = await makeRepo();
    await fs.writeFile(path.join(repo, "a.ts"), 'import { b } from "./b";');
    await fs.writeFile(path.join(repo, "b.ts"), 'import { a } from "./a";');

    const files = await walkEligibleFiles(repo);
    const result = await buildRepoWideDependencyGraph(files);

    expect(result.repoWideCircularDependencyCount).toBe(1);
  });

  it("reports zero coupling for unrelated files", async () => {
    const repo = await makeRepo();
    await fs.writeFile(path.join(repo, "a.ts"), "export const a = 1;");
    await fs.writeFile(path.join(repo, "b.ts"), "export const b = 2;");

    const files = await walkEligibleFiles(repo);
    const result = await buildRepoWideDependencyGraph(files);

    expect(result.repoWideAvgCoupling).toBe(0);
    expect(result.repoWideCircularDependencyCount).toBe(0);
  });
});
