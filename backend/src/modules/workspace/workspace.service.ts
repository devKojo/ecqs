import { fetchRawSource, type FetchedSource } from "@infra/net/safe-fetch";
import { isStaticAnalysisLanguageSupported, runStaticAnalysis, type StaticAnalysisResult } from "@infra/static-analysis/eslint-analyzer";
import { isSnippetLanguageSupported, runSnippet, supportedSnippetLanguages } from "@infra/sandbox/docker-sandbox";
import { compareSnippets, refactorSnippet, type SnippetComparison, type SnippetRefactorResult } from "@infra/ai/code-review-chain";
import { scanOwaspPatterns, type OwaspFinding } from "@infra/security/owasp-patterns";
import { apiHazardPenalty, scanApiHazards, type ApiHazardFinding } from "@infra/security/api-hazards";
import {
  checkDependenciesWithStatus,
  detectManifest,
  MANIFEST_FILENAMES,
  type DependencyVulnerabilityResult,
  type ManifestEcosystem,
} from "@infra/security/osv-client";
import { detectSecrets, type SecretFinding } from "@infra/signals/security-signals";
import { computeCyclomaticComplexity } from "@infra/signals/complexity-signals";
import { computeMaintainabilitySignal } from "@infra/signals/maintainability-signals";
import { computeDocumentationCoverage } from "@infra/signals/documentation-signals";
import { computeReliabilitySignal } from "@infra/signals/reliability-signals";
import { computeArchitectureSignal } from "@infra/signals/architecture-signals";
import { languageForPath, type SampledFile } from "@infra/signals/sample-parser";
import { assertWithinParseBudget } from "@infra/parsing/parser";
import type { StaticFinding } from "@infra/static-analysis/eslint-analyzer";
import type { RawMetric } from "@modules/scoring/scoring.service";
import { componentStatusOf, deriveEvaluation, type EvaluationDerivation } from "@modules/scoring/derivation";
import { collectTraceEvidence, type TraceEvidence } from "@infra/signals/trace-evidence";
import { computeQualityAttributeSignals, type QualityAttributeSignals } from "@infra/signals/quality-attribute-signals";
import { computeCoverage, type IsoCoverage } from "@modules/scoring/quality-model/coverage";
import { workspaceObservations } from "@modules/scoring/quality-model/observations";
import { computeScoreHonesty, type ScoreHonesty } from "@modules/scoring/score-honesty";
import { WORKSPACE_METRIC_VERSION, WORKSPACE_POLICY_ID } from "@shared/pipeline-versions";
import { securityDetectorCoverage, type DetectorCoverage, type DetectorId } from "@infra/security/detector-coverage";
import { normaliseMetric } from "@modules/scoring/signal-category-map";
import { resolveWeights, WeightProfileNotFoundError } from "@modules/weight-profiles/weight-profiles.service";
import type { WeightMap } from "@modules/weight-profiles/weight-profiles.types";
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
  c: "c",
  cpp: "cpp",
  csharp: "cs",
  php: "php",
};

function toSampledFile(code: string, language: string): SampledFile {
  const ext = EXTENSION_FOR_LANGUAGE[language.toLowerCase()] ?? "txt";
  return { path: `snippet.${ext}`, content: code };
}

// Raised for a language the static-analysis pipeline has no extractors for: analysing it anyway would score
// the code as plain text and return a meaningless result.
export class UnsupportedLanguageError extends Error {
  constructor(language: string) {
    super(
      `${language} isn't supported for analysis yet. Supported languages: ${STATIC_ANALYSIS_LANGUAGES.map((l) => l.key).join(", ")}.`
    );
  }
}

export function isStaticLanguageSupported(language: string): boolean {
  const key = language.toLowerCase();
  // jsx / tsx are listed under their base language but are valid identifiers for the same extractors.
  return key === "jsx" || key === "tsx" || STATIC_ANALYSIS_LANGUAGES.some((l) => l.key === key);
}

export interface SupportedLanguagesInfo {
  staticAnalysisLanguages: { key: string; label: string }[];
  dependencyManifests: { ecosystem: ManifestEcosystem; filename: string; label: string }[];
  dynamicExecutionLanguages: string[];
}

// Single source of truth for the "Supported Languages" indicator in the
// workspace UI - keys/order mirror EXTENSION_FOR_LANGUAGE above (tsx/jsx are
// listed under their base language rather than as separate entries, since
// they get the exact same signal extractors).
const STATIC_ANALYSIS_LANGUAGES: { key: string; label: string }[] = [
  { key: "javascript", label: "JavaScript (.js, .jsx, .mjs, .cjs)" },
  { key: "typescript", label: "TypeScript (.ts, .tsx, .mts, .cts)" },
  { key: "python", label: "Python" },
  { key: "java", label: "Java" },
  { key: "go", label: "Go" },
  { key: "c", label: "C (.c, .h)" },
  { key: "cpp", label: "C++ (.cpp, .hpp)" },
  { key: "csharp", label: "C# (.cs)" },
  { key: "php", label: "PHP (.php)" },
];

const MANIFEST_LABELS: Record<ManifestEcosystem, string> = {
  npm: "JavaScript / TypeScript",
  PyPI: "Python",
  Maven: "Java",
  Go: "Go",
  NuGet: "C#",
};

export function getSupportedLanguages(): SupportedLanguagesInfo {
  return {
    staticAnalysisLanguages: STATIC_ANALYSIS_LANGUAGES,
    dependencyManifests: Object.entries(MANIFEST_FILENAMES).map(([ecosystem, filename]) => ({
      ecosystem: ecosystem as ManifestEcosystem,
      filename,
      label: MANIFEST_LABELS[ecosystem as ManifestEcosystem],
    })),
    dynamicExecutionLanguages: supportedSnippetLanguages(),
  };
}

// Mirrors static.worker.ts's severityBucket - kept as a local copy since
// that one isn't exported and the two pipelines don't share a module today.
function severityBucket(severity: string): "critical" | "high" | "medium" {
  const s = severity.toUpperCase();
  if (s.includes("CRIT")) return "critical";
  if (s.includes("HIGH")) return "high";
  return "medium";
}

export interface EcqsBreakdownEntry {
  value: number;
  weight: number;
  contribution: number;
  interpretation: string;
}

export interface EcqsMethodology {
  description: string;
  weights: Record<string, number>;
  benchmarks: readonly { min: number; label: string }[];
  componentDescriptions: Record<string, string>;
  metricDescriptions: Record<string, string>;
}

// Status of the dependency-CVE check (traceability spec 9.4 / 10.1): MEASURED only when a manifest was analysed and
// OSV.dev answered. NOT_APPLICABLE (no manifest) and FAILED (OSV unreachable) never count as "no vulnerabilities".
export interface DependencyCheckStatus {
  status: "MEASURED" | "NOT_APPLICABLE" | "FAILED";
  reason?: string;
}

// How the weights used for a run were chosen (traceability spec 11.3). FALLBACK_BALANCED means the requested or default
// profile could not be used and the built-in Balanced weights stood in; the run still scores, but is flagged.
export interface WeightResolution {
  source: "PROFILE_ID" | "USER_DEFAULT" | "FALLBACK_BALANCED";
  reason?: string;
}

// Additive provenance and honesty facts stored with every static result (traceability spec 10.4, Phase A).
export interface EcqsAudit extends ScoreHonesty {
  metricVersion: string;
  policyId: string;
  dependencyChecks: DependencyCheckStatus;
  // Whether each security detector has rules for this input's language. UNSUPPORTED detectors are left out of the
  // Security mean rather than scored as a clean 100.
  detectorCoverage: Record<DetectorId, DetectorCoverage>;
  // Filled in by the controller, which is the only place the weight resolution is known.
  weightResolution?: WeightResolution;
  // How this run maps onto the ISO/IEC 25010 quality model: which sub-characteristics had evidence, what happened to each signal
  // (extracted, could not be extracted, not applicable) and what ECQS cannot assess at all. A read-only view; it changes no score.
  iso25010?: IsoCoverage;
}

export interface EcqsReport {
  score: number;
  interpretation: string;
  // Why the interpretation was limited, when it was.
  caveat?: string;
  methodology: EcqsMethodology;
  breakdown: Record<string, EcqsBreakdownEntry>;
  audit?: EcqsAudit;
}

// The score-interpretation benchmark thresholds, returned on every report so
// the frontend can render the same "benchmarks used" table in its report
// methodology section instead of hardcoding a second copy of these numbers.
const ECQS_SCORE_BENCHMARKS = [
  { min: 85, label: "Excellent" },
  { min: 70, label: "Good" },
  { min: 50, label: "Fair" },
  { min: 0, label: "Needs Attention" },
] as const;

// Findings returned per analysis; the score is computed from all of them.
export const MAX_RETURNED_FINDINGS = 500;

export interface StaticAnalysisWithSignalsResult extends StaticAnalysisResult {
  // Present only when the findings list was cut to MAX_RETURNED_FINDINGS.
  findingsTruncated?: { total: number; shown: number };
  security: {
    owaspFindings: OwaspFinding[];
    secrets: SecretFinding[];
    dependencyVulnerabilities: DependencyVulnerabilityResult[];
    // Deprecated, removed and insecure language/library APIs (api-hazards.ts).
    apiHazards: ApiHazardFinding[];
  };
  signals: {
    avgCyclomaticComplexity: number;
    maxCyclomaticComplexity: number;
    duplicationPercent: number;
    avgFunctionLength: number;
    docCoveragePercent: number;
    errorHandlingCoveragePercent: number;
    loggingCoveragePercent: number;
    // Static proxies for ISO/IEC 25010 sub-characteristics; null = nothing in the input to evaluate. Not in the ECQS total.
    accessibilityViolationCount: number | null;
    recoverabilityCoveragePercent: number | null;
    hardcodedEnvironmentCount: number;
    installabilityPinnedPercent: number | null;
  };
  ecqs: EcqsReport;
}

// The official ECQS weights (spec §10.2) — mirrors the seeded "Balanced
// Default" profile in weight-profiles.service.ts. Used as the fallback when a
// profile can't be resolved (e.g. the DB is briefly unreachable), so scoring
// a pasted snippet never fails just because of the weight lookup.
const BALANCED_DEFAULT_WEIGHTS: WeightMap = { ms: 0.25, ais: 0.2, ss: 0.2, ts: 0.15, ds: 0.1, ps: 0.1 };

// Resolves the weights a workspace run is scored with: the chosen profile, or
// the one marked default in Weight Profiles when none is chosen. An unknown
// (e.g. since-deleted) profile id falls back to the default profile; any other
// lookup failure falls back to the balanced defaults.
export async function resolveWorkspaceWeightsDetailed(
  userId: string,
  weightProfileId?: string
): Promise<{ weights: WeightMap; resolution: WeightResolution }> {
  const requested: WeightResolution["source"] = weightProfileId ? "PROFILE_ID" : "USER_DEFAULT";
  try {
    return { weights: await resolveWeights(userId, weightProfileId), resolution: { source: requested } };
  } catch (err) {
    if (err instanceof WeightProfileNotFoundError && weightProfileId) {
      // The profile was deleted (or never existed) after being selected: score with the default profile instead
      // of failing the run.
      try {
        return {
          weights: await resolveWeights(userId),
          resolution: { source: "USER_DEFAULT", reason: "The selected weight profile was not found; the default profile was used" },
        };
      } catch (fallbackErr) {
        console.error("Failed to resolve the default weight profile, using balanced defaults", fallbackErr);
        return {
          weights: BALANCED_DEFAULT_WEIGHTS,
          resolution: { source: "FALLBACK_BALANCED", reason: "The selected and default weight profiles could not be loaded" },
        };
      }
    }
    console.error("Failed to resolve weight profile, using balanced defaults", err);
    return { weights: BALANCED_DEFAULT_WEIGHTS, resolution: { source: "FALLBACK_BALANCED", reason: "The weight profile could not be loaded" } };
  }
}

export async function resolveWorkspaceWeights(userId: string, weightProfileId?: string): Promise<WeightMap> {
  return (await resolveWorkspaceWeightsDetailed(userId, weightProfileId)).weights;
}

const COMPONENT_WEIGHT_KEY: Record<string, keyof WeightMap> = {
  maintainability: "ms",
  architecturalIntegrity: "ais",
  security: "ss",
  testing: "ts",
  documentation: "ds",
  performance: "ps",
};

// Human-readable description of what each ECQS component and raw metric
// measures — surfaced in the workspace report's methodology section so a
// reader can see not just the numbers but what they mean and how they're
// weighted into the final score.
const ECQS_COMPONENT_DESCRIPTIONS: Record<string, string> = {
  maintainability: "How easy the code is to read, change, and extend safely — lint hygiene, duplication, and function size.",
  architecturalIntegrity: "Structural health of the codebase — god classes and circular dependencies, penalised from a starting score of 100.",
  security: "Presence of hardcoded secrets and OWASP-pattern vulnerabilities (SQL injection, XSS, path traversal, etc.).",
  testing: "How well the code is exercised by tests — neutral (70) for a single snippet with no test suite to measure.",
  documentation: "Coverage of doc comments (JSDoc, docstrings) on functions and classes.",
  performance: "Cyclomatic complexity of functions — how many independent paths through the code a reader/tester must consider. In ISO/IEC 25010 terms this is a maintainability attribute (testability, analysability), not performance efficiency.",
};

const ECQS_METRIC_DESCRIPTIONS: Record<string, string> = {
  eslintErrorDensity: "ESLint errors per 100 lines of code.",
  eslintWarningDensity: "ESLint warnings per 100 lines of code.",
  duplicationPercent: "Percentage of token-shingles that recur elsewhere in the sample (near-duplicate code).",
  avgFunctionLength: "Average number of lines per function.",
  avgCyclomaticComplexity: "Average number of decision points (branches, logical operators) per function, plus 1.",
  docCoveragePercent: "Percentage of functions/classes with a leading doc comment or docstring.",
  secretsFound: "Count of likely hardcoded credentials (named patterns or high-entropy strings).",
  owaspFindingsCount: "Count of structural matches against common OWASP Top 10 vulnerability patterns.",
  apiHazardPenalty: "Points deducted for deprecated, removed or insecure API usage (critical 25, high 15, medium 8, low 3 per finding; capped at 100).",
  godClassCandidates: "Count of classes exceeding 500 lines and 20 methods.",
  circularDependencyCount: "Count of circular import clusters detected in the sample.",
  dependencyVulnCriticalCount: "Count of declared dependencies with a known critical-severity CVE (via OSV.dev).",
  dependencyVulnHighCount: "Count of declared dependencies with a known high-severity CVE (via OSV.dev).",
  dependencyVulnMediumCount: "Count of declared dependencies with a known medium/moderate-severity CVE (via OSV.dev).",
};

// No interpretation/grading text exists anywhere else in the codebase for a
// 0-100 score — this bucketing is new and only defined once, here.
function interpret(score: number): string {
  return ECQS_SCORE_BENCHMARKS.find((b) => score >= b.min)!.label;
}

// A file that does not parse leaves most AST signals unmeasured, so those score as if clean. The number is left alone
// (the trace's formula check must still hold) but the label must not call such a file Excellent or Good.
export function hasSyntaxError(findings: StaticFinding[]): boolean {
  return findings.some((f) => f.severity === "error" && (f.ruleId === "syntax-error" || (f.ruleId === null && /parsing error/i.test(f.message))));
}
export function interpretWithSyntaxCap(score: number, findings: StaticFinding[]): string {
  const label = interpret(score);
  return hasSyntaxError(findings) && (label === "Excellent" || label === "Good") ? "Fair" : label;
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
  severityCounts: { critical: number; high: number; medium: number },
  dependencyChecks: DependencyCheckStatus,
  detectorCoverage: Record<DetectorId, DetectorCoverage>,
  totalLoc: number,
  profileWeights: WeightMap,
  language: string,
  attributes: QualityAttributeSignals
): { report: EcqsReport; derivation: EvaluationDerivation } {
  const covered = (id: DetectorId) => detectorCoverage[id] !== "UNSUPPORTED";
  const metrics: RawMetric[] = [
    // ESLint only lints JavaScript and TypeScript. For any other language its density signals are left out, so a language it
    // could not look at is not scored as a clean 100 (workspace metric version 1.3.0).
    ...(isStaticAnalysisLanguageSupported(language)
      ? [
          { name: "eslintErrorDensity", value: countDensity(findings, "error", totalLoc) },
          { name: "eslintWarningDensity", value: countDensity(findings, "warning", totalLoc) },
        ]
      : []),
    { name: "duplicationPercent", value: signals.duplicationPercent },
    { name: "avgFunctionLength", value: signals.avgFunctionLength },
    { name: "avgCyclomaticComplexity", value: signals.avgCyclomaticComplexity },
    { name: "docCoveragePercent", value: signals.docCoveragePercent },
    // A detector with no rules for this language could not look, so its signal is left out instead of scoring a clean 100.
    ...(covered("secrets") ? [{ name: "secretsFound", value: security.secrets.length }] : []),
    ...(covered("owaspPatterns") ? [{ name: "owaspFindingsCount", value: security.owaspFindings.length }] : []),
    ...(covered("apiHazards") ? [{ name: "apiHazardPenalty", value: apiHazardPenalty(security.apiHazards) }] : []),
    // The dependency-CVE signals are scored only when the check really ran (manifest analysed and OSV answered).
    // Otherwise they are left out, so a missing check is not scored as a clean 100 (workspace metric version 1.2.0).
    ...(dependencyChecks.status === "MEASURED"
      ? [
          { name: "dependencyVulnCriticalCount", value: severityCounts.critical },
          { name: "dependencyVulnHighCount", value: severityCounts.high },
          { name: "dependencyVulnMediumCount", value: severityCounts.medium },
        ]
      : []),
  ];

  // One derivation supplies the component scores, their status and the total, so they cannot disagree.
  const derivation = deriveEvaluation(metrics, profileWeights);
  const componentScores = derivation.componentScores;
  const score = derivation.total;
  const audit: EcqsAudit = {
    ...computeScoreHonesty(componentStatusOf(derivation), componentScores, profileWeights),
    metricVersion: WORKSPACE_METRIC_VERSION,
    policyId: WORKSPACE_POLICY_ID,
    dependencyChecks,
    detectorCoverage,
    iso25010: computeCoverage(
      workspaceObservations({
        language,
        derivationSignals: derivation.signals.map((x) => ({ name: x.name, normalised: x.normalised })),
        eslintApplied: isStaticAnalysisLanguageSupported(language),
        detectorCoverage,
        dependencyChecks,
        // Extracted by the Workspace but not part of the ECQS total (the reliability pair feeds the separate PRI index).
        extracted: ["errorHandlingCoveragePercent", "loggingCoveragePercent", "circularDependencyCount", "godClassCandidates"],
        attributes,
      })
    ),
  };

  const breakdown: Record<string, EcqsBreakdownEntry> = {};
  for (const [component, value] of Object.entries(componentScores)) {
    const weight = profileWeights[COMPONENT_WEIGHT_KEY[component]!];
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

  const weights = Object.fromEntries(Object.entries(COMPONENT_WEIGHT_KEY).map(([component, key]) => [component, profileWeights[key]]));

  const report: EcqsReport = {
    score,
    interpretation: interpretWithSyntaxCap(score, findings),
    ...(hasSyntaxError(findings) ? { caveat: "The source has syntax errors, so most code signals could not be measured. The label is capped at Fair." } : {}),
    methodology: {
      description:
        "ECQS (Enterprise Code Quality Score) is a weighted composite of 6 dimensions, each normalised to a 0-100 scale " +
        "where higher is better. The final score is the sum of each dimension's score multiplied by its weight below.",
      weights,
      benchmarks: ECQS_SCORE_BENCHMARKS,
      componentDescriptions: ECQS_COMPONENT_DESCRIPTIONS,
      metricDescriptions: ECQS_METRIC_DESCRIPTIONS,
    },
    breakdown,
    audit,
  };
  return { report, derivation };
}

// ESLint (JS/TS-only, `findings`) stays exactly as before; this now also runs
// the same tree-sitter-based signal/OWASP-pattern extractors the full repo
// submission pipeline uses (static.worker.ts), scoped to this one snippet,
// so the workspace's "Static Analysis" panel isn't limited to ESLint output.
// When the pasted/uploaded snippet looks like a dependency manifest
// (package.json/npm, requirements.txt/PyPI, pom.xml/Maven, go.mod/Go), this
// also runs the same OSV.dev dependency-CVE check the full repo submission
// pipeline runs (static.worker.ts) - so pasting a manifest into the
// workspace surfaces known-vulnerable dependencies too, not just OWASP
// pattern/secret findings.
export async function analyzeStatic(
  code: string,
  language: string,
  filename?: string,
  weights: WeightMap = BALANCED_DEFAULT_WEIGHTS
): Promise<StaticAnalysisWithSignalsResult> {
  return (await analyzeStaticDetailed(code, language, filename, weights)).result;
}

// What the Trace needs beyond the report: the derivation the score came from and the per-instance evidence behind each
// signal. Neither is sent in the response; the controller builds the Trace from them and stores that.
export interface StaticAnalysisDetailed {
  result: StaticAnalysisWithSignalsResult;
  derivation: EvaluationDerivation;
  evidence: TraceEvidence;
}

export async function analyzeStaticDetailed(
  code: string,
  language: string,
  filename?: string,
  weights: WeightMap = BALANCED_DEFAULT_WEIGHTS
): Promise<StaticAnalysisDetailed> {
  // A dependency manifest (package.json, requirements.txt, ...) is analysed for vulnerable dependencies whatever its
  // "language" (json, text, ...) is.
  const manifest = detectManifest(code, filename);
  if (!manifest && !isStaticLanguageSupported(language)) throw new UnsupportedLanguageError(language);
  const files = [toSampledFile(code, language)];
  // Refuse input whose parse blows the time budget (the parse is synchronous, so it would otherwise stall every user).
  assertWithinParseBudget(files[0].content, languageForPath(files[0].path) ?? language);
  const eslintResult = runStaticAnalysis(code, language);

  const complexity = computeCyclomaticComplexity(files);
  const maintainability = computeMaintainabilitySignal(files);
  const documentation = computeDocumentationCoverage(files);
  const reliability = computeReliabilitySignal(files);
  const architecture = computeArchitectureSignal(files);

  const dependencyOutcome = manifest ? await checkDependenciesWithStatus(manifest) : null;
  const dependencyVulnerabilities = dependencyOutcome?.results ?? [];
  const dependencyChecks: DependencyCheckStatus = !dependencyOutcome
    ? { status: "NOT_APPLICABLE", reason: "No dependency manifest in this input" }
    : dependencyOutcome.status === "failed"
      ? { status: "FAILED", reason: dependencyOutcome.reason }
      : { status: "MEASURED" };
  const severityCounts = { critical: 0, high: 0, medium: 0 };
  for (const dep of dependencyVulnerabilities) {
    for (const vuln of dep.vulnerabilities) severityCounts[severityBucket(vuln.severity)] += 1;
  }

  const attributes = computeQualityAttributeSignals(files, code, manifest);
  const security = {
    owaspFindings: scanOwaspPatterns(files),
    secrets: detectSecrets(files),
    dependencyVulnerabilities,
    apiHazards: scanApiHazards(files),
  };
  const signals = {
    avgCyclomaticComplexity: complexity.avgCyclomaticComplexity,
    maxCyclomaticComplexity: complexity.maxCyclomaticComplexity,
    duplicationPercent: maintainability.duplicationPercent,
    avgFunctionLength: maintainability.avgFunctionLength,
    docCoveragePercent: documentation.coveragePercent,
    errorHandlingCoveragePercent: reliability.errorHandlingCoveragePercent,
    loggingCoveragePercent: reliability.loggingCoveragePercent,
    ...attributes,
  };
  const totalLoc = code.split("\n").length;

  const built = buildEcqsReport(
      eslintResult.findings,
      signals,
      security,
      { godClassCandidates: architecture.godClassCandidates, circularDependencyCount: architecture.circularDependencyCount },
      severityCounts,
      dependencyChecks,
      securityDetectorCoverage(language),
      totalLoc,
      weights,
      language,
      attributes
    );
  // The score above counts every finding; only the list sent back (and stored) is capped, so one noisy file can't
  // produce a multi-megabyte response.
  const total = eslintResult.findings.length;
  const capped = total > MAX_RETURNED_FINDINGS;
  return {
    result: {
      ...eslintResult,
      findings: capped ? eslintResult.findings.slice(0, MAX_RETURNED_FINDINGS) : eslintResult.findings,
      ...(capped ? { findingsTruncated: { total, shown: MAX_RETURNED_FINDINGS } } : {}),
      security,
      signals,
      ecqs: built.report,
    },
    derivation: built.derivation,
    evidence: collectTraceEvidence(files),
  };
}

export interface DynamicAnalysisResult {
  supported: boolean;
  exitCode: number | null;
  output: string;
  durationMs: number;
  timedOut: boolean;
  /** Sandbox probe for Time behaviour and Resource utilization (ISO/IEC 25010); absent when it could not be read. */
  probe?: { wallTimeMs: number; peakMemoryMb: number | null; cpuTimeMs: number | null };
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

  const { probe, ...result } = await runSnippet(code, language);
  // Wall time is measured inside the container around the program (compile step included, container start-up excluded); memory and CPU come from the container's cgroup. A run that
  // timed out or was killed has no memory/CPU reading, and no probe is reported for it.
  return {
    supported: true,
    ...result,
    ...(probe && !result.timedOut ? { probe: { ...probe, wallTimeMs: probe.wallTimeMs ?? result.durationMs } } : {}),
    supportedLanguages: supportedSnippetLanguages(),
  };
}

export async function generateSnippetRefactor(code: string, language: string, filename: string): Promise<SnippetRefactorResult> {
  if (!isStaticLanguageSupported(language)) throw new UnsupportedLanguageError(language);
  return refactorSnippet(code, language, filename);
}

export interface WorkspaceComparisonResult extends SnippetComparison {
  // ECQS score of Source A minus Source B (positive when A scores higher).
  scoreDelta: number;
  // Reuses each side's own ECQS report (workspace.service.ts's own
  // analyzeStatic, the same scoring the Static Analysis panel uses) rather
  // than a second AI judgement of "quality" — the ECQS score already is an
  // objective refactor-quality signal: the lower a side's score, the more
  // refactoring it needs, and so the lower its relative quality here.
  refactorQuality: {
    A: EcqsReport;
    B: EcqsReport;
  };
}

// Not sent to the frontend as part of the comparison response (that would
// duplicate the whole per-side report inline) - kept server-side so the
// controller can auto-save a linkable, full static-analysis history entry
// per side alongside the comparison itself.
export interface WorkspaceComparisonWithFullStatic extends WorkspaceComparisonResult {
  fullStaticResult: { A: StaticAnalysisWithSignalsResult; B: StaticAnalysisWithSignalsResult };
  // The same two analyses with their derivations and evidence, for building each side's Trace.
  detailed: { A: StaticAnalysisDetailed; B: StaticAnalysisDetailed };
}

export async function compareSources(input: CompareSnippetsInput, weights: WeightMap = BALANCED_DEFAULT_WEIGHTS): Promise<WorkspaceComparisonWithFullStatic> {
  // Reject an unsupported language before spending an AI call on it.
  for (const source of [input.sourceA, input.sourceB]) {
    if (!isStaticLanguageSupported(source.language)) throw new UnsupportedLanguageError(source.language);
  }
  const [comparison, staticA, staticB] = await Promise.all([
    compareSnippets(input.sourceA, input.sourceB),
    analyzeStaticDetailed(input.sourceA.code, input.sourceA.language, input.sourceA.filename, weights),
    analyzeStaticDetailed(input.sourceB.code, input.sourceB.language, input.sourceB.filename, weights),
  ]);

  // The headline winner is the side with the higher ECQS score, not the AI's own verdict: the score is the
  // objective measure the rest of the page shows, so the two can never disagree. The AI's reasoning still
  // supplies the summary and differences.
  const scoreDelta = Math.round((staticA.result.ecqs.score - staticB.result.ecqs.score) * 10) / 10;
  const winner: "A" | "B" | "tie" = scoreDelta > 0 ? "A" : scoreDelta < 0 ? "B" : "tie";

  return {
    ...comparison,
    winner,
    scoreDelta,
    refactorQuality: { A: staticA.result.ecqs, B: staticB.result.ecqs },
    fullStaticResult: { A: staticA.result, B: staticB.result },
    detailed: { A: staticA, B: staticB },
  };
}
