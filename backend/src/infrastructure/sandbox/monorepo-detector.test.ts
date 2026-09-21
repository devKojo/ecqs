import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import { detectRepoProfile } from "./monorepo-detector";

const tempDirs: string[] = [];

async function makeRepo(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "ecqs-monorepo-test-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe("detectRepoProfile", () => {
  it("treats a plain single-project repo as non-monorepo", async () => {
    const repo = await makeRepo();
    await fs.writeFile(path.join(repo, "package.json"), "{}");

    const profile = await detectRepoProfile(repo);

    expect(profile.isMonorepo).toBe(false);
    expect(profile.projects).toEqual([{ name: path.basename(repo), path: ".", manifestType: "npm" }]);
  });

  it("detects pnpm workspaces via pnpm-workspace.yaml", async () => {
    const repo = await makeRepo();
    await fs.writeFile(path.join(repo, "pnpm-workspace.yaml"), "packages:\n  - apps/*\n");
    await fs.mkdir(path.join(repo, "apps", "web"), { recursive: true });
    await fs.writeFile(path.join(repo, "apps", "web", "package.json"), "{}");

    const profile = await detectRepoProfile(repo);

    expect(profile.isMonorepo).toBe(true);
    expect(profile.workspaceTool).toBe("pnpm");
    expect(profile.projects).toEqual([{ name: "web", path: path.join("apps", "web"), manifestType: "npm" }]);
  });

  it("detects a monorepo purely by directory convention (no workspace config)", async () => {
    const repo = await makeRepo();
    await fs.mkdir(path.join(repo, "services", "auth"), { recursive: true });
    await fs.writeFile(path.join(repo, "services", "auth", "go.mod"), "module auth\n");
    await fs.mkdir(path.join(repo, "services", "payments"), { recursive: true });
    await fs.writeFile(path.join(repo, "services", "payments", "pom.xml"), "<project/>");

    const profile = await detectRepoProfile(repo);

    expect(profile.isMonorepo).toBe(true);
    expect(profile.workspaceTool).toBe("directory-convention");
    expect(profile.projects).toHaveLength(2);
    expect(profile.projects.map((p) => p.name).sort()).toEqual(["auth", "payments"]);
  });

  it("gives npm-workspaces priority detection from package.json's workspaces field", async () => {
    const repo = await makeRepo();
    await fs.writeFile(path.join(repo, "package.json"), JSON.stringify({ workspaces: ["packages/*"] }));
    await fs.mkdir(path.join(repo, "packages", "core"), { recursive: true });
    await fs.writeFile(path.join(repo, "packages", "core", "package.json"), "{}");

    const profile = await detectRepoProfile(repo);

    expect(profile.workspaceTool).toBe("npm-workspaces");
  });
});
