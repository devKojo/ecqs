import fs from "node:fs/promises";
import path from "node:path";

export type WorkspaceTool = "pnpm" | "npm-workspaces" | "nx" | "turborepo" | "lerna" | "directory-convention";

export interface RepoProject {
  name: string;
  path: string; // relative to repo root; "." for a non-monorepo
  manifestType?: "npm" | "python" | "maven" | "gradle" | "go" | "unknown";
}

export interface RepoProfile {
  isMonorepo: boolean;
  workspaceTool?: WorkspaceTool;
  projects: RepoProject[]; // always at least one entry
}

const MONOREPO_ROOT_DIRS = ["apps", "packages", "services", "libs"];

const MANIFEST_BY_FILENAME: Record<string, RepoProject["manifestType"]> = {
  "package.json": "npm",
  "pyproject.toml": "python",
  "requirements.txt": "python",
  "pom.xml": "maven",
  "build.gradle": "gradle",
  "build.gradle.kts": "gradle",
  "go.mod": "go",
};

async function exists(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function detectWorkspaceTool(repoRoot: string): Promise<WorkspaceTool | undefined> {
  if (await exists(path.join(repoRoot, "pnpm-workspace.yaml"))) return "pnpm";
  if (await exists(path.join(repoRoot, "nx.json"))) return "nx";
  if (await exists(path.join(repoRoot, "turbo.json"))) return "turborepo";
  if (await exists(path.join(repoRoot, "lerna.json"))) return "lerna";

  const rootPackageJson = path.join(repoRoot, "package.json");
  if (await exists(rootPackageJson)) {
    try {
      const parsed = JSON.parse(await fs.readFile(rootPackageJson, "utf8"));
      if (Array.isArray(parsed.workspaces) || Array.isArray(parsed.workspaces?.packages)) return "npm-workspaces";
    } catch {
      // malformed package.json - fall through to directory-convention detection
    }
  }
  return undefined;
}

async function detectManifestType(projectDir: string): Promise<RepoProject["manifestType"]> {
  for (const [filename, type] of Object.entries(MANIFEST_BY_FILENAME)) {
    if (await exists(path.join(projectDir, filename))) return type;
  }
  return "unknown";
}

async function findConventionalProjects(repoRoot: string): Promise<RepoProject[]> {
  const projects: RepoProject[] = [];
  for (const rootDirName of MONOREPO_ROOT_DIRS) {
    const rootDir = path.join(repoRoot, rootDirName);
    const subdirs = await fs.readdir(rootDir, { withFileTypes: true }).catch(() => []);
    for (const dirent of subdirs) {
      if (!dirent.isDirectory()) continue;
      const projectPath = path.join(rootDirName, dirent.name);
      const manifestType = await detectManifestType(path.join(repoRoot, projectPath));
      if (manifestType !== "unknown") {
        projects.push({ name: dirent.name, path: projectPath, manifestType });
      }
    }
  }
  return projects;
}

// Runs once, right after acquisition, on the acquired repo's host directory
// - a plain filesystem read (no sandbox execution needed, unlike test
// running: reading a config file's content isn't running the repo's code).
export async function detectRepoProfile(repoRoot: string): Promise<RepoProfile> {
  const workspaceTool = await detectWorkspaceTool(repoRoot);
  const conventionalProjects = await findConventionalProjects(repoRoot);

  if (workspaceTool || conventionalProjects.length > 0) {
    return {
      isMonorepo: true,
      workspaceTool: workspaceTool ?? "directory-convention",
      projects: conventionalProjects.length > 0 ? conventionalProjects : [{ name: path.basename(repoRoot), path: "." }],
    };
  }

  const manifestType = await detectManifestType(repoRoot);
  return {
    isMonorepo: false,
    projects: [{ name: path.basename(repoRoot), path: ".", manifestType }],
  };
}
