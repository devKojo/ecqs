import type { SampledFile } from "./sample-parser";
import { parseFiles, namedDescendants } from "@infra/parsing/ast-utils";

const LOG_CALLEE_PATTERN = /^(console\.(log|warn|error|info|debug)|logger\.\w+|logging\.\w+|log\.\w+|System\.out\.\w+|System\.err\.\w+)$/;

export interface ReliabilitySignal {
  errorHandlingCoveragePercent: number; // try/catch presence relative to async call sites, feeds PRI
  loggingCoveragePercent: number; // structured logging call presence per file, feeds PRI
}

// AST-based proxies for the spec's PRI inputs (§10.4): a file "does async
// work" if it contains an await/`.then()` node (LanguageProfile.isAsyncConstruct),
// and "handles errors" if it also contains a try node. This is still a
// per-file proxy, not true try/catch-to-call-site binding (which would need
// to prove the specific async call is inside the try block's subtree), but it
// now uses real AST node presence uniformly across languages instead of a
// regex on raw source text.
export function computeReliabilitySignal(files: SampledFile[]): ReliabilitySignal {
  const astFiles = parseFiles(files);
  if (astFiles.length === 0) return { errorHandlingCoveragePercent: 100, loggingCoveragePercent: 100 };

  let asyncFileCount = 0;
  let asyncFilesWithTryCount = 0;
  let filesWithLoggingCount = 0;

  for (const file of astFiles) {
    const nodes = namedDescendants(file.root);

    const hasAsync = nodes.some((n) => file.profile.isAsyncConstruct(n));
    if (hasAsync) {
      asyncFileCount += 1;
      const hasTry = file.root.descendantsOfType(file.profile.tryNodeTypes).length > 0;
      if (hasTry) asyncFilesWithTryCount += 1;
    }

    const hasLogging = file.root.descendantsOfType(file.profile.callNodeTypes).some((call) => {
      const callee = file.profile.calleeName(call);
      return !!callee && LOG_CALLEE_PATTERN.test(callee);
    });
    if (hasLogging) filesWithLoggingCount += 1;
  }

  const errorHandlingCoveragePercent = asyncFileCount === 0 ? 100 : (asyncFilesWithTryCount / asyncFileCount) * 100;
  const loggingCoveragePercent = (filesWithLoggingCount / astFiles.length) * 100;

  return { errorHandlingCoveragePercent, loggingCoveragePercent };
}
