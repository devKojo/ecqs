import type { SampledFile } from "./sample-parser";
import { languageForPath } from "./sample-parser";

const TRY_PATTERN = /\btry\s*\{/;
const ASYNC_CALL_PATTERN = /\bawait\b|\.then\(/;
const LOG_CALL_PATTERN = /\b(console\.(log|warn|error|info)|logger\.\w+)\s*\(/;

export interface ReliabilitySignal {
  errorHandlingCoveragePercent: number; // try/catch presence relative to async call sites, feeds PRI
  loggingCoveragePercent: number; // structured logging call presence per file, feeds PRI
}

// Coarse proxies for the spec's PRI inputs (§10.4): rather than true
// try/catch-to-call-site binding (which needs an AST), this counts files
// containing at least one async operation and reports what fraction of them
// also contain a try/catch, and what fraction of all sampled files contain
// at least one logging call.
export function computeReliabilitySignal(files: SampledFile[]): ReliabilitySignal {
  const relevant = files.filter((f) => languageForPath(f.path));
  if (relevant.length === 0) return { errorHandlingCoveragePercent: 100, loggingCoveragePercent: 100 };

  const asyncFiles = relevant.filter((f) => ASYNC_CALL_PATTERN.test(f.content));
  const asyncFilesWithTryCatch = asyncFiles.filter((f) => TRY_PATTERN.test(f.content));
  const filesWithLogging = relevant.filter((f) => LOG_CALL_PATTERN.test(f.content));

  const errorHandlingCoveragePercent = asyncFiles.length === 0 ? 100 : (asyncFilesWithTryCatch.length / asyncFiles.length) * 100;
  const loggingCoveragePercent = (filesWithLogging.length / relevant.length) * 100;

  return { errorHandlingCoveragePercent, loggingCoveragePercent };
}
