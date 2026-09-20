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
import { computeArchitectureSignal } from "@infra/signals/architecture-signals";
import type { SampledFile } from "@infra/signals/sample-parser";
import type { StaticFinding } from "@infra/static-analysis/eslint-analyzer";
import { computeComponentScores, computeEcqs, type RawMetric } from "@modules/scoring/scoring.service";
import { normaliseMetric } from "@modules/scoring/signal-category-map";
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

export interface EcqsBreakdownEntry {
  value: number;
  weight: number;
  contribution: number;
  interpretation: string;
}

export interface EcqsReport {
  score: number;
  breakdown: Record<string, EcqsBreakdownEntry>;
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
  ecqs: EcqsReport;
}

// The official ECQS weights (spec §10.2) — mirrors the seeded "Balanced
// Default" profile in weight-profiles.service.ts. Duplicated as a plain
// constant (rather than calling resolveWeights()) so scoring a pasted
// snippet never needs a DB round-trip.
const BALANCED_DEFAULT_WEIGHTS = { ms: 0.25, ais: 0.2, ss: 0.2, ts: 0.15, ds: 0.1, ps: 0.1 };

const COMPONENT_WEIGHT_KEY: Record<string, keyof typeof BALANCED_DEFAULT_WEIGHTS> = {
  maintainability: "ms",
  architecturalIntegrity: "ais",
  security: "ss",
  testing: "ts",
  documentation: "ds",
  performance: "ps",
};

// No interpretation/grading text exists anywhere else in the codebase for a
// 0-100 score — this bucketing is new and only defined once, here.
function interpret(score: number): string {
  if (score >= 85) return "Excellent";
  if (score >= 70) return "Good";
  if (score >= 50) return "Fair";
  return "Needs Attention";
}

function countDensity(findings: StaticFinding[], severity: "error" | "warning", totalLoc: number): number {
  const loc100 = Math.max(totalLoc / 100, 1);
  return findings.filter((f) => f.severity === severity).length / loc100;
}

// Rolls the same signals already computed for the panel into the app's real
// ECQS composite score (computeComponentScores/computeEcqs — the exact
// functions evaluation.service.ts uses for a full repo submission), so a
// pasted snippet's score is never a parallel, drifting reimplementation.
function buildEcqsReport(
  findings: StaticFinding[],
  signals: StaticAnalysisWithSignalsResult["signals"],
  security: StaticAnalysisWithSignalsResult["security"],
  architecture: { godClassCandidates: number; circularDependencyCount: number },
  totalLoc: number
): EcqsReport {
  const metrics: RawMetric[] = [
    { name: "eslintErrorDensity", value: countDensity(findings, "error", totalLoc) },
    { name: "eslintWarningDensity", value: countDensity(findings, "warning", totalLoc) },
    { name: "duplicationPercent", value: signals.duplicationPercent },
    { name: "avgFunctionLength", value: signals.avgFunctionLength },
    { name: "avgCyclomaticComplexity", value: signals.avgCyclomaticComplexity },
    { name: "docCoveragePercent", value: signals.docCoveragePercent },
    { name: "secretsFound", value: security.secrets.length },
    { name: "owaspFindingsCount", value: security.owaspFindings.length },
  ];

  const componentScores = computeComponentScores(metrics);
  const score = computeEcqs(componentScores, BALANCED_DEFAULT_WEIGHTS);

  const breakdown: Record<string, EcqsBreakdownEntry> = {};
  for (const [component, value] of Object.entries(componentScores)) {
    const weight = BALANCED_DEFAULT_WEIGHTS[COMPONENT_WEIGHT_KEY[component]!];
    breakdown[component] = { value, weight, contribution: value * weight, interpretation: interpret(value) };
  }
  for (const metric of metrics) {
    // Every metric name assembled above is mapped in signal-category-map.ts,
    // so normaliseMetric always returns a real 0-100 score here; the 0
    // fallback only guards against a future metric being added above without
    // a matching map entry.
    const normalised = normaliseMetric(metric.name, metric.value) ?? 0;
    breakdown[metric.name] = { value: metric.value, weight: 1, contribution: metric.value, interpretation: interpret(normalised) };
  }
  // Not in signal-category-map.ts (they feed Architectural Integrity's own
  // penalty formula directly, not a normalised 0-100 score) — interpreted
  // with a simple "any is bad" rule instead.
  for (const [name, value] of Object.entries(architecture)) {
    breakdown[name] = { value, weight: 1, contribution: value, interpretation: value === 0 ? "Good" : "Needs Attention" };
  }

  return { score, breakdown };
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
  const architecture = computeArchitectureSignal(files);

  const security = {
    owaspFindings: scanOwaspPatterns(files),
    secrets: detectSecrets(files),
  };
  const signals = {
    avgCyclomaticComplexity: complexity.avgCyclomaticComplexity,
    maxCyclomaticComplexity: complexity.maxCyclomaticComplexity,
    duplicationPercent: maintainability.duplicationPercent,
    avgFunctionLength: maintainability.avgFunctionLength,
    docCoveragePercent: documentation.coveragePercent,
    errorHandlingCoveragePercent: reliability.errorHandlingCoveragePercent,
    loggingCoveragePercent: reliability.loggingCoveragePercent,
  };
  const totalLoc = code.split("\n").length;

  return {
    ...eslintResult,
    security,
    signals,
    ecqs: buildEcqsReport(
      eslintResult.findings,
      signals,
      security,
      { godClassCandidates: architecture.godClassCandidates, circularDependencyCount: architecture.circularDependencyCount },
      totalLoc
    ),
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
