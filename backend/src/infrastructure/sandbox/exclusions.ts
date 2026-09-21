// Single source of truth for which directories/files the Repo Analysis
// pipeline's filesystem walk (fs-walk.ts and its callers) never descends
// into or selects. Consolidates what used to be duplicated `-not -path`
// clauses across multiple bash `find` pipelines into one list.
export const EXCLUDED_DIRECTORY_NAMES = [
  "node_modules",
  ".git",
  "dist",
  "build",
  "coverage",
  "vendor",
  "generated",
  ".next",
  ".nuxt",
  "__pycache__",
  "target",
  "bin",
  "obj",
];

const EXCLUDED_DIRECTORY_SET = new Set(EXCLUDED_DIRECTORY_NAMES);

export function isExcludedDirectoryName(name: string): boolean {
  return EXCLUDED_DIRECTORY_SET.has(name);
}

// Kept separate from the directory exclusions (opt-in per caller) since
// today only the static-analysis sample excludes test files - an AI review
// or a future test-quality metric may still want them included.
const TEST_FILE_PATTERN = /\.(test|spec)\.[^./]+$/;

export function isTestFilePath(filePath: string): boolean {
  return TEST_FILE_PATTERN.test(filePath);
}
