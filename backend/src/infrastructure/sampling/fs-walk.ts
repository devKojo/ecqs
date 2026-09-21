import fs from "node:fs/promises";
import path from "node:path";
import { languageForPath, isTestFile } from "@infra/signals/sample-parser";
import { isExcludedDirectoryName } from "@infra/sandbox/exclusions";

export interface RepoFileMeta {
  path: string; // repo-root-relative, forward-slash normalised
  absPath: string;
  sizeBytes: number;
  language: string | null;
  isEntryPointCandidate: boolean;
}

const ENTRY_POINT_BASENAMES = new Set(["index", "main", "app", "server", "cli", "program"]);

function isEntryPointCandidate(relPath: string): boolean {
  const parsed = path.parse(relPath);
  return ENTRY_POINT_BASENAMES.has(parsed.name.toLowerCase());
}

async function walk(dir: string, repoRoot: string, out: RepoFileMeta[]): Promise<void> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (isExcludedDirectoryName(entry.name)) continue;
      await walk(path.join(dir, entry.name), repoRoot, out);
      continue;
    }
    if (!entry.isFile()) continue;

    const absPath = path.join(dir, entry.name);
    const relPath = path.relative(repoRoot, absPath).split(path.sep).join("/");
    const language = languageForPath(relPath);
    if (!language) continue; // only files the signal pipeline can actually analyze are eligible

    const stat = await fs.stat(absPath).catch(() => null);
    if (!stat) continue;

    out.push({
      path: relPath,
      absPath,
      sizeBytes: stat.size,
      language,
      isEntryPointCandidate: isEntryPointCandidate(relPath),
    });
  }
}

export interface WalkOptions {
  // Exclude test files (matched via isTestFile) - on for production-code sampling, off when test files matter.
  excludeTests?: boolean;
}

// Recursively walks an acquired repo's host directory (or a monorepo
// sub-project directory within it), applying the shared exclusion list.
// Pure filesystem read - safe on an already-cloned repo, no sandboxing
// needed since nothing here executes repo code.
export async function walkEligibleFiles(repoRoot: string, options: WalkOptions = {}): Promise<RepoFileMeta[]> {
  const { excludeTests = true } = options;
  const files: RepoFileMeta[] = [];
  await walk(repoRoot, repoRoot, files);
  return excludeTests ? files.filter((f) => !isTestFile(f.path)) : files;
}
