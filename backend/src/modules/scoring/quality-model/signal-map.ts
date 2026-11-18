// Which ISO/IEC 25010 sub-characteristic each ECQS signal and dimension is evidence for. This is ECQS's judgement, recorded so a
// researcher can see it and disagree with it. It is kept apart from the method registry on purpose: tagging a signal does not
// change a formula, so it must not change a method's content hash or any version.
//
// Strength:
//   DIRECT            the dimension is the standard's characteristic (same scope and name)
//   SUB_CHARACTERISTIC the dimension is one sub-characteristic of a characteristic
//   PROXY             an indirect indicator of the attribute, not a measurement of it
//   ECQS_ADDITION     ECQS measures it but the standard has no attribute for it
// Every signal is a PROXY. ISO/IEC 25023 defines the measures the standard itself uses, and none of ECQS's heuristic normalisers
// is claimed to be one; no 25023 identifiers are attached because the standard text could not be consulted.

export type MappingStrength = "DIRECT" | "SUB_CHARACTERISTIC" | "PROXY" | "ECQS_ADDITION";

export interface SignalMapping {
  signal: string;
  subId: string;
  strength: MappingStrength;
  rationale: string;
  /** Other sub-characteristics the same signal also informs. */
  alsoSupports?: string[];
  /** Counted in the ECQS total in at least one analysis path. */
  scored: boolean;
  /** Which analyses produce it. */
  availableIn: ("workspace" | "repo")[];
  /** False for signals that cannot be reproduced exactly: LLM-derived ones and run-time measurements (timing, memory). */
  reproducible: boolean;
}

const WS = ["workspace", "repo"] as const;
const REPO = ["repo"] as const;

export const SIGNAL_MAPPINGS: readonly SignalMapping[] = [
  { signal: "eslintErrorDensity", subId: "reliability.maturity", strength: "PROXY", rationale: "The twelve core rules flag defect-class problems (undefined references, unreachable code, duplicate keys); fewer is weak evidence of fewer latent faults", scored: true, availableIn: [...WS], reproducible: true },
  { signal: "eslintWarningDensity", subId: "maintainability.analysability", strength: "PROXY", rationale: "Warnings (unused variables, loose equality, var) are readability findings", scored: true, availableIn: [...WS], reproducible: true },
  { signal: "duplicationPercent", subId: "maintainability.modifiability", strength: "PROXY", rationale: "Repeated token windows mean a change must be made in several places", alsoSupports: ["maintainability.reusability"], scored: true, availableIn: [...WS], reproducible: true },
  { signal: "avgFunctionLength", subId: "maintainability.analysability", strength: "PROXY", rationale: "Longer functions take longer to read and diagnose", scored: true, availableIn: [...WS], reproducible: true },
  { signal: "avgAfferentCoupling", subId: "maintainability.modularity", strength: "PROXY", rationale: "How many modules depend on a module bounds the impact of changing it", scored: true, availableIn: [...REPO], reproducible: true },
  { signal: "avgEfferentCoupling", subId: "maintainability.modularity", strength: "PROXY", rationale: "How many modules a module depends on bounds what can break it", scored: true, availableIn: [...REPO], reproducible: true },
  { signal: "aiQualityScore", subId: "maintainability.analysability", strength: "PROXY", rationale: "A language-model review of readability; not reproducible, so it is excluded from any claim of repeatability", scored: true, availableIn: [...REPO], reproducible: false },
  { signal: "secretsFound", subId: "security.confidentiality", strength: "PROXY", rationale: "Hard-coded credentials expose confidential data to anyone who can read the code", scored: true, availableIn: [...WS], reproducible: true },
  { signal: "owaspFindingsCount", subId: "security.integrity", strength: "PROXY", rationale: "Injection and path-traversal patterns let input alter data or behaviour; pattern matching only, no taint analysis", scored: true, availableIn: [...WS], reproducible: true },
  { signal: "apiHazardPenalty", subId: "security.integrity", strength: "PROXY", rationale: "Deprecated or insecure API use; a provisional rule catalogue", scored: true, availableIn: [...WS], reproducible: true },
  { signal: "dependencyVulnCriticalCount", subId: "security.integrity", strength: "PROXY", rationale: "Known critical vulnerabilities in declared dependencies (OSV.dev)", scored: true, availableIn: [...WS], reproducible: true },
  { signal: "dependencyVulnHighCount", subId: "security.integrity", strength: "PROXY", rationale: "Known high-severity vulnerabilities in declared dependencies (OSV.dev)", scored: true, availableIn: [...WS], reproducible: true },
  { signal: "dependencyVulnMediumCount", subId: "security.integrity", strength: "PROXY", rationale: "Known medium-severity vulnerabilities in declared dependencies (OSV.dev)", scored: true, availableIn: [...WS], reproducible: true },
  { signal: "testToCodeRatio", subId: "maintainability.testability", strength: "PROXY", rationale: "Shows tests exist; testability itself is how easily tests can be established, which this does not measure", scored: true, availableIn: [...REPO], reproducible: true },
  { signal: "dynamicAnalysisSuccess", subId: "reliability.maturity", strength: "PROXY", rationale: "A clean run is weak evidence of maturity; it says nothing about correctness", scored: true, availableIn: [...REPO], reproducible: true },
  { signal: "docCoveragePercent", subId: "maintainability.analysability", strength: "PROXY", rationale: "Documented declarations make code easier to understand; coverage is not documentation quality", scored: true, availableIn: [...WS], reproducible: true },
  { signal: "avgCyclomaticComplexity", subId: "maintainability.testability", strength: "PROXY", rationale: "Cyclomatic complexity bounds the number of independent paths, hence the tests needed; it is not a measure of run-time performance", alsoSupports: ["maintainability.analysability"], scored: true, availableIn: [...WS], reproducible: true },
  { signal: "circularDependencyCount", subId: "maintainability.modularity", strength: "PROXY", rationale: "Import cycles couple components so that a change cannot stay local", scored: true, availableIn: [...WS], reproducible: true },
  { signal: "godClassCandidates", subId: "maintainability.modularity", strength: "PROXY", rationale: "Oversized classes concentrate responsibilities that should be separate components", scored: true, availableIn: [...WS], reproducible: true },
  { signal: "aiAntiPatternCount", subId: "maintainability.analysability", strength: "PROXY", rationale: "Anti-patterns reported by a language-model review; not reproducible", scored: true, availableIn: [...REPO], reproducible: false },
  // Measured but not in the ECQS total (they feed the separate PRI index).
  { signal: "errorHandlingCoveragePercent", subId: "reliability.fault-tolerance", strength: "PROXY", rationale: "Share of files doing async work that also contain error handling; a per-file proxy", scored: false, availableIn: [...WS], reproducible: true },
  { signal: "loggingCoveragePercent", subId: "security.accountability", strength: "PROXY", rationale: "Share of files that contain logging calls; a weak proxy for actions being traceable", scored: false, availableIn: [...WS], reproducible: true },
  { signal: "recoverabilityCoveragePercent", subId: "reliability.recoverability", strength: "PROXY", rationale: "Share of files doing I/O that also contain a retry, timeout or cleanup construct; a per-file proxy", scored: false, availableIn: [...WS], reproducible: true },
  { signal: "accessibilityViolationCount", subId: "usability.accessibility", strength: "PROXY", rationale: "Markup patterns that break common accessibility rules (missing alt text, unlabelled controls, missing page language); web markup only", scored: false, availableIn: [...WS], reproducible: true },
  { signal: "hardcodedEnvironmentCount", subId: "portability.adaptability", strength: "PROXY", rationale: "Lines that fix an environment into the code (localhost addresses, absolute paths, hard-coded ports) make it harder to adapt to another one", scored: false, availableIn: [...WS], reproducible: true },
  { signal: "installabilityPinnedPercent", subId: "portability.installability", strength: "PROXY", rationale: "Share of declared dependencies pinned to an exact version, the reproducibility half of installability; a lockfile cannot be seen in a single input", scored: false, availableIn: [...WS], reproducible: true },
  { signal: "wallTimeMs", subId: "performance-efficiency.time-behaviour", strength: "PROXY", rationale: "Wall-clock time of one sandbox run of the snippet, including any compile step; a proxy at snippet scale, not response time under load. Measured by Dynamic Analysis", scored: false, availableIn: [...WS], reproducible: false },
  { signal: "peakMemoryMb", subId: "performance-efficiency.resource-utilization", strength: "PROXY", rationale: "Peak memory of one sandbox run (cgroup high-water mark), including any compile step; a proxy at snippet scale. Measured by Dynamic Analysis", scored: false, availableIn: [...WS], reproducible: false },
];

// The six ECQS dimensions against the standard. The point of this table is to say plainly which dimension is a characteristic,
// which is a sub-characteristic, and which has no counterpart.
export interface DimensionMapping {
  dimension: "maintainability" | "architecturalIntegrity" | "security" | "testing" | "documentation" | "performance";
  characteristicId: string;
  subId: string | null;
  strength: MappingStrength;
  note: string;
}

export const DIMENSION_MAPPINGS: readonly DimensionMapping[] = [
  { dimension: "maintainability", characteristicId: "maintainability", subId: null, strength: "DIRECT", note: "Four other ECQS dimensions are also Maintainability sub-characteristics." },
  { dimension: "architecturalIntegrity", characteristicId: "maintainability", subId: "maintainability.modularity", strength: "SUB_CHARACTERISTIC", note: "Cycles and oversized classes are modularity concerns. ECQS also fixes this dimension at 100 in the Workspace, where it is not measured." },
  { dimension: "security", characteristicId: "security", subId: null, strength: "DIRECT", note: "Authenticity and non-repudiation are not assessed." },
  { dimension: "testing", characteristicId: "maintainability", subId: "maintainability.testability", strength: "PROXY", note: "Test-to-code ratio shows tests exist; it does not measure testability. Fixed at 70 in the Workspace, where it is not measured." },
  { dimension: "documentation", characteristicId: "maintainability", subId: "maintainability.analysability", strength: "ECQS_ADDITION", note: "The standard has no documentation attribute. Documentation is kept as an ECQS addition that supports analysability." },
  { dimension: "performance", characteristicId: "maintainability", subId: "maintainability.testability", strength: "PROXY", note: "Its only signal is cyclomatic complexity, which is not ISO Performance efficiency (time behaviour, resource utilization, capacity). Nothing in ECQS measures those yet." },
];

export const ISO_MAPPING_VERSION = "1.0.0";

const BY_SIGNAL = new Map(SIGNAL_MAPPINGS.map((m) => [m.signal, m]));
export const mappingFor = (signal: string): SignalMapping | undefined => BY_SIGNAL.get(signal);
