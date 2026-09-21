import fs from "node:fs/promises";
import path from "node:path";
import { isExcludedDirectoryName } from "@infra/sandbox/exclusions";
import { detectManifest, checkDependencies, type DependencyVulnerabilityResult } from "@infra/security/osv-client";
import { resolveRelativeImport, countCircularDependencyClusters } from "@infra/signals/architecture-signals";
import { extractImportSpecifiers } from "@infra/parsing/import-extractor";
import { walkEligibleFiles, type RepoFileMeta } from "./fs-walk";
import { average } from "@infra/parsing/ast-utils";

const MANIFEST_FILENAMES = ["package.json", "requirements.txt", "pom.xml", "go.mod"];
const MANIFEST_EXTENSIONS = [".csproj"];

function isManifestFilename(name: string): boolean {
  return MANIFEST_FILENAMES.includes(name) || MANIFEST_EXTENSIONS.some((ext) => name.endsWith(ext));
}

export interface ManifestFile {
  path: string; // repo-root-relative
  absPath: string;
}

// Walks the FULL repo tree (not the sampled 40 files) so dependency CVE
// checks never depend on whether a manifest happened to land in the
// sample - a monorepo can have several manifests across sub-projects, all
// of which get checked.
export async function findManifestFiles(repoRoot: string, subRoots: string[] = [""]): Promise<ManifestFile[]> {
  const found: ManifestFile[] = [];

  async function walk(dir: string): Promise<void> {
    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (isExcludedDirectoryName(entry.name)) continue;
        await walk(path.join(dir, entry.name));
        continue;
      }
      if (entry.isFile() && isManifestFilename(entry.name)) {
        const absPath = path.join(dir, entry.name);
        found.push({ path: path.relative(repoRoot, absPath).split(path.sep).join("/"), absPath });
      }
    }
  }

  await Promise.all(subRoots.map((sub) => walk(sub ? path.join(repoRoot, sub) : repoRoot)));
  return found;
}

function dedupeVulnerabilities(results: DependencyVulnerabilityResult[]): DependencyVulnerabilityResult[] {
  const seen = new Map<string, DependencyVulnerabilityResult>();
  for (const result of results) {
    const key = `${result.ecosystem}:${result.package}:${result.version}`;
    if (!seen.has(key)) seen.set(key, result);
  }
  return [...seen.values()];
}

// Repo-wide dependency CVE check (spec §15.1) - independent of file
// sampling. detectManifest/checkDependencies themselves need no changes:
// they already operate purely on manifest content, not on the sample.
export async function checkRepoWideDependencyVulnerabilities(
  repoRoot: string,
  subRoots?: string[]
): Promise<DependencyVulnerabilityResult[]> {
  const manifests = await findManifestFiles(repoRoot, subRoots);
  const results: DependencyVulnerabilityResult[] = [];

  for (const manifest of manifests) {
    const content = await fs.readFile(manifest.absPath, "utf8").catch(() => null);
    if (content === null) continue;
    const match = detectManifest(content, manifest.path);
    if (match) results.push(...(await checkDependencies(match)));
  }

  return dedupeVulnerabilities(results);
}

export interface RepoWideDependencyGraphResult {
  repoWideCircularDependencyCount: number;
  repoWideAvgCoupling: number;
}

// Repo-wide dependency graph (spec §15.2) - a LIGHTWEIGHT graph, deliberately
// built from regex import extraction (import-extractor.ts) rather than full
// tree-sitter parsing of every repo file, since this only needs edges, not
// structural info. Reuses resolveRelativeImport and the Tarjan SCC cycle
// detector from architecture-signals.ts verbatim - only the candidate-match
// search space changes, from the sampled ~40 files to every eligible file
// in the repo. Additive alongside (not replacing) the sample-scoped
// ArchitectureSignal computed on the static-analysis sample.
export async function buildRepoWideDependencyGraph(allFiles: RepoFileMeta[]): Promise<RepoWideDependencyGraphResult> {
  const filePaths = new Set(allFiles.map((f) => f.path));
  const dependsOn = new Map<string, Set<string>>();

  for (const file of allFiles) {
    const content = await fs.readFile(file.absPath, "utf8").catch(() => "");
    const targets = new Set<string>();
    for (const specifier of extractImportSpecifiers(file.path, content)) {
      const resolved = resolveRelativeImport(file.path, specifier);
      const candidate = [...filePaths].find((p) => p === resolved || p.startsWith(`${resolved}.`) || p === `${resolved}/index.ts`);
      if (candidate) targets.add(candidate);
    }
    dependsOn.set(file.path, targets);
  }

  const efferentCounts = [...dependsOn.values()].map((set) => set.size);
  const afferentCounts = new Map<string, number>();
  for (const targets of dependsOn.values()) {
    for (const target of targets) afferentCounts.set(target, (afferentCounts.get(target) ?? 0) + 1);
  }
  const allCounts = [...efferentCounts, ...afferentCounts.values()];

  return {
    repoWideCircularDependencyCount: countCircularDependencyClusters(dependsOn),
    repoWideAvgCoupling: average(allCounts),
  };
}

// Convenience wrapper: walks the full repo tree and builds the graph in one
// call, for callers that don't already have a RepoFileMeta[] on hand.
export async function analyzeRepoWideDependencyGraph(repoRoot: string, subRoots?: string[]): Promise<RepoWideDependencyGraphResult> {
  const roots = subRoots?.length ? subRoots : [""];
  const allFiles = (await Promise.all(roots.map((sub) => walkEligibleFiles(sub ? path.join(repoRoot, sub) : repoRoot)))).flat();
  return buildRepoWideDependencyGraph(allFiles);
}
