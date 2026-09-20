import { fetchRawSource, type FetchedSource } from "@infra/net/safe-fetch";
import { runStaticAnalysis, type StaticAnalysisResult } from "@infra/static-analysis/eslint-analyzer";
import { isSnippetLanguageSupported, runSnippet, supportedSnippetLanguages } from "@infra/sandbox/docker-sandbox";
import { compareSnippets, refactorSnippet, type SnippetComparison, type SnippetRefactorSuggestion } from "@infra/ai/code-review-chain";
import { scanOwaspPatterns, type OwaspFinding } from "@infra/security/owasp-patterns";
import { detectSecrets, type SecretFinding } from "@infra/signals/security-signals";
import { computeCyclomaticComplexity } from "@infra/signals/complexity-signals";
import { computeMaintainabilitySignal } from "@infra/signals/maintainability-signals";
import { computeDocumentationCoverage } from "@infra/signals/documentation-signals";
import { computeReliabilitySignal } from "@infra/signals/reliability-signals";
import type { SampledFile } from "@infra/signals/sample-parser";
import type { CompareSnippetsInput } from "./workspace.types";

export async function fetchSource(url: string): Promise<FetchedSource> {
  return fetchRawSource(url);
}

// Maps the workspace's own language selector onto the synthetic filename
// extension the tree-sitter signal extractors resolve a language from (see
// sample-parser.ts's languageForPath) — the extractors take a SampledFile[],
// not a (code, language) pair directly.
const EXTENSION_FOR_LANGUAGE: Record<string, string> = {
  javascript: "js",
  typescript: "ts",
  tsx: "tsx",
  jsx: "jsx",
  python: "py",
  java: "java",
  go: "go",
};

function toSampledFile(code: string, language: string): SampledFile {
  const ext = EXTENSION_FOR_LANGUAGE[language.toLowerCase()] ?? "txt";
  return { path: `snippet.${ext}`, content: code };
}

export interface StaticAnalysisWithSignalsResult extends StaticAnalysisResult {
  security: {
    owaspFindings: OwaspFinding[];
    secrets: SecretFinding[];
  };
  signals: {
    avgCyclomaticComplexity: number;
    maxCyclomaticComplexity: number;
    duplicationPercent: number;
    avgFunctionLength: number;
    docCoveragePercent: number;
    errorHandlingCoveragePercent: number;
    loggingCoveragePercent: number;
  };
}

// ESLint (JS/TS-only, `findings`) stays exactly as before; this now also runs
// the same tree-sitter-based signal/OWASP-pattern extractors the full repo
// submission pipeline uses (static.worker.ts), scoped to this one snippet,
// so the workspace's "Static Analysis" panel isn't limited to ESLint output.
export function analyzeStatic(code: string, language: string): StaticAnalysisWithSignalsResult {
  const eslintResult = runStaticAnalysis(code, language);
  const files = [toSampledFile(code, language)];

  const complexity = computeCyclomaticComplexity(files);
  const maintainability = computeMaintainabilitySignal(files);
  const documentation = computeDocumentationCoverage(files);
  const reliability = computeReliabilitySignal(files);

  return {
    ...eslintResult,
    security: {
      owaspFindings: scanOwaspPatterns(files),
      secrets: detectSecrets(files),
    },
    signals: {
      avgCyclomaticComplexity: complexity.avgCyclomaticComplexity,
      maxCyclomaticComplexity: complexity.maxCyclomaticComplexity,
      duplicationPercent: maintainability.duplicationPercent,
      avgFunctionLength: maintainability.avgFunctionLength,
      docCoveragePercent: documentation.coveragePercent,
      errorHandlingCoveragePercent: reliability.errorHandlingCoveragePercent,
      loggingCoveragePercent: reliability.loggingCoveragePercent,
    },
  };
}

export interface DynamicAnalysisResult {
  supported: boolean;
  exitCode: number | null;
  output: string;
  durationMs: number;
  timedOut: boolean;
  supportedLanguages: string[];
}

export async function analyzeDynamic(code: string, language: string): Promise<DynamicAnalysisResult> {
  if (!isSnippetLanguageSupported(language)) {
    return {
      supported: false,
      exitCode: null,
      output: "",
      durationMs: 0,
      timedOut: false,
      supportedLanguages: supportedSnippetLanguages(),
    };
  }

  const result = await runSnippet(code, language);
  return { supported: true, ...result, supportedLanguages: supportedSnippetLanguages() };
}

export async function generateSnippetRefactor(code: string, language: string, filename: string): Promise<SnippetRefactorSuggestion> {
  return refactorSnippet(code, language, filename);
}

export async function compareSources(input: CompareSnippetsInput): Promise<SnippetComparison> {
  return compareSnippets(input.sourceA, input.sourceB);
}
