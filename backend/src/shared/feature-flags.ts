// A function rather than a frozen constant so it's re-read per call (matters
// for an ops toggle taking effect without a process restart) and trivially
// mockable in tests via process.env, consistent with this codebase's
// existing convention of raw process.env reads with inline defaults.
export function isRepoAnalysisEnabled(): boolean {
  return process.env.REPO_ANALYSIS_ENABLED !== "false";
}
