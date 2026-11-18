import type { Trace } from "~/types/trace";
import type { IsoCoverage } from "~/types/iso25010";

export interface Side {
  filename: string;
  code: string;
  language: string | null;
  // Set once the user manually picks a language from the badge dropdown -
  // CodeEditorPanel then uses this instead of auto-detection until the user
  // switches back to "Auto-detect" (null), so a wrong guess (or a language
  // the heuristics simply can't tell apart, like plain C vs C++) can always
  // be corrected for accurate parsing.
  manualLanguage: string | null;
}

export interface StaticFinding {
  line: number;
  column: number;
  ruleId: string | null;
  severity: "warning" | "error";
  message: string;
}
export interface OwaspFinding {
  owaspCategory: string;
  cweId: string;
  line: number;
  snippet: string;
  remediationHint: string;
}
export interface SecretFinding {
  line: number;
  kind: string;
  snippet: string;
}
export interface DependencyVulnerability {
  id: string;
  summary: string;
  severity: string;
}
export interface DependencyVulnerabilityResult {
  package: string;
  version: string;
  ecosystem: string;
  vulnerabilities: DependencyVulnerability[];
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
  benchmarks: { min: number; label: string }[];
  componentDescriptions: Record<string, string>;
  metricDescriptions: Record<string, string>;
}
export type ApiHazardSeverity = "critical" | "high" | "medium" | "low";
export type ApiHazardCategory = "deprecated" | "insecure-api" | "weak-crypto" | "unsafe-memory" | "insecure-config";

// A use of a deprecated, removed or insecure API found by syntax-specific rules (see api-hazard-rules.ts).
export interface ApiHazardFinding {
  ruleId: string;
  category: ApiHazardCategory;
  severity: ApiHazardSeverity;
  cweId: string;
  file: string;
  line: number;
  column: number;
  snippet: string;
  title: string;
  message: string;
  remediation: string;
  replacement?: string;
  deprecatedSince?: string;
  removedIn?: string;
  confidence: "high" | "medium";
}

export interface StaticResult {
  supported: boolean;
  findings: StaticFinding[];
  security: {
    owaspFindings: OwaspFinding[];
    secrets: SecretFinding[];
    dependencyVulnerabilities: DependencyVulnerabilityResult[];
    // Absent on runs saved before API-hazard scanning existed.
    apiHazards?: ApiHazardFinding[];
  };
  signals: {
    avgCyclomaticComplexity: number;
    maxCyclomaticComplexity: number;
    duplicationPercent: number;
    avgFunctionLength: number;
    docCoveragePercent: number;
    errorHandlingCoveragePercent: number;
    loggingCoveragePercent: number;
    accessibilityViolationCount?: number | null;
    recoverabilityCoveragePercent?: number | null;
    hardcodedEnvironmentCount?: number;
    installabilityPinnedPercent?: number | null;
  };
  ecqs: {
    score: number;
    interpretation: string;
    methodology: EcqsMethodology;
    breakdown: Record<string, EcqsBreakdownEntry>;
    audit?: { iso25010?: IsoCoverage };
  };
  runId?: string | null;
  // The Trace for this run (Trace mode). Null when none could be built; absent on older stored results.
  trace?: Trace | null;
  // Set when a saved run is reopened from history and has no trace because it was created before tracing existed.
  traceMissing?: "legacy";
}
export interface DynamicResult {
  runId?: string | null;
  // The Trace for this run (Trace mode). Null when none could be built; absent on older stored results.
  trace?: Trace | null;
  // Set when a saved run is reopened from history and has no trace because it was created before tracing existed.
  traceMissing?: "legacy";
  supported: boolean;
  exitCode: number | null;
  output: string;
  durationMs: number;
  timedOut: boolean;
  probe?: { wallTimeMs: number; peakMemoryMb: number | null; cpuTimeMs: number | null };
  supportedLanguages: string[];
}
export interface RefactorSuggestion {
  issue: string;
  severity?: "LOW" | "MEDIUM" | "HIGH";
  explanation: string;
  before: string;
  after: string;
  // Repo-analysis suggestions also carry the file and the review concern they fix.
  id?: string;
  file?: string;
  concern?: string;
}
// One AI pass returns every issue it found; the UI pages through them.
export interface RefactorResult {
  runId?: string | null;
  // The Trace for this run (Trace mode). Null when none could be built; absent on older stored results.
  trace?: Trace | null;
  // Set when a saved run is reopened from history and has no trace because it was created before tracing existed.
  traceMissing?: "legacy";
  suggestions: RefactorSuggestion[];
}
export interface EcqsReport {
  score: number;
  interpretation: string;
  methodology: EcqsMethodology;
  breakdown: Record<string, EcqsBreakdownEntry>;
}
export interface CompareResult {
  winner: "A" | "B" | "tie";
  // Source A's ECQS score minus Source B's.
  scoreDelta?: number;
  summary: string;
  differences: string[];
  refactorQuality: { A: EcqsReport; B: EcqsReport };
  staticRunId: { A: string | null; B: string | null };
  runId: string | null;
  // The Trace for this run (Trace mode). Null when none could be built; absent on older stored results.
  trace?: Trace | null;
  // Set when a saved run is reopened from history and has no trace because it was created before tracing existed.
  traceMissing?: "legacy";
}
export interface SupportedLanguagesInfo {
  staticAnalysisLanguages: { key: string; label: string }[];
  dependencyManifests: { ecosystem: string; filename: string; label: string }[];
  dynamicExecutionLanguages: string[];
}
