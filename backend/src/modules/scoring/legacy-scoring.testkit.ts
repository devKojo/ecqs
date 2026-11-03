// The scoring logic as it was before the derivation tree and the signal-definition table, copied verbatim. It exists only
// as a test oracle: normaliser-parity.test.ts and scoring-parity.test.ts require the new code to match it to the last bit,
// so moving the formulas into data could not change a single historical score. Do not import this from production code.

export function clamp(value: number, min = 0, max = 100): number {
  return Math.min(max, Math.max(min, value));
}

export const LEGACY_SIGNALS: Record<string, { component: string; toScore: (v: number) => number }> = {
  eslintErrorDensity: { component: "maintainability", toScore: (v) => clamp(100 - v * 20) },
  eslintWarningDensity: { component: "maintainability", toScore: (v) => clamp(100 - v * 10) },
  duplicationPercent: { component: "maintainability", toScore: (v) => clamp(100 - v * 10) },
  avgFunctionLength: { component: "maintainability", toScore: (v) => clamp(100 - Math.max(0, v - 25) * 2) },
  avgAfferentCoupling: { component: "maintainability", toScore: (v) => clamp(100 - Math.max(0, v - 8) * 10) },
  avgEfferentCoupling: { component: "maintainability", toScore: (v) => clamp(100 - Math.max(0, v - 8) * 10) },
  aiQualityScore: { component: "maintainability", toScore: (v) => clamp(v) },
  secretsFound: { component: "security", toScore: (v) => (v > 0 ? 0 : 100) },
  owaspFindingsCount: { component: "security", toScore: (v) => clamp(100 - v * 20) },
  apiHazardPenalty: { component: "security", toScore: (v) => clamp(100 - v) },
  dependencyVulnCriticalCount: { component: "security", toScore: (v) => clamp(100 - v * 50) },
  dependencyVulnHighCount: { component: "security", toScore: (v) => clamp(100 - v * 20) },
  dependencyVulnMediumCount: { component: "security", toScore: (v) => clamp(100 - v * 5) },
  testToCodeRatio: { component: "testing", toScore: (v) => clamp((v / 0.5) * 100) },
  dynamicAnalysisSuccess: { component: "testing", toScore: (v) => clamp(v) },
  docCoveragePercent: { component: "documentation", toScore: (v) => clamp(v) },
  avgCyclomaticComplexity: { component: "performance", toScore: (v) => clamp(100 - Math.max(0, v - 10) * 6.67) },
};

export interface LegacyMetric {
  name: string;
  value: number;
}

export interface LegacyComponents {
  maintainability: number;
  architecturalIntegrity: number;
  security: number;
  testing: number;
  documentation: number;
  performance: number;
}

export interface LegacyWeights {
  ms: number;
  ais: number;
  ss: number;
  ts: number;
  ds: number;
  ps: number;
}

function getMetric(metrics: LegacyMetric[], name: string, fallback = 0): number {
  return metrics.find((m) => m.name === name)?.value ?? fallback;
}

function legacyArchitecturalIntegrity(metrics: LegacyMetric[]): number {
  const circularDeps = getMetric(metrics, "circularDependencyCount");
  const godClasses = getMetric(metrics, "godClassCandidates");
  const antiPatterns = getMetric(metrics, "aiAntiPatternCount");
  const penalty = circularDeps * 10 + godClasses * 15 + antiPatterns * 8;
  return clamp(100 - penalty);
}

type Averaged = "maintainability" | "security" | "testing" | "documentation" | "performance";

export function legacyComponentScores(metrics: LegacyMetric[]): LegacyComponents {
  const sums: Record<Averaged, { total: number; count: number }> = {
    maintainability: { total: 0, count: 0 },
    security: { total: 0, count: 0 },
    testing: { total: 0, count: 0 },
    documentation: { total: 0, count: 0 },
    performance: { total: 0, count: 0 },
  };
  for (const metric of metrics) {
    const def = Object.prototype.hasOwnProperty.call(LEGACY_SIGNALS, metric.name) ? LEGACY_SIGNALS[metric.name] : undefined;
    if (!def) continue;
    const score = def.toScore(metric.value);
    const key = def.component as Averaged;
    sums[key].total += score;
    sums[key].count += 1;
  }
  const average = (key: Averaged) => (sums[key].count === 0 ? 70 : sums[key].total / sums[key].count);
  return {
    maintainability: average("maintainability"),
    architecturalIntegrity: legacyArchitecturalIntegrity(metrics),
    security: average("security"),
    testing: average("testing"),
    documentation: average("documentation"),
    performance: average("performance"),
  };
}

export function legacyEcqs(components: LegacyComponents, weights: LegacyWeights): number {
  return (
    components.maintainability * weights.ms +
    components.architecturalIntegrity * weights.ais +
    components.security * weights.ss +
    components.testing * weights.ts +
    components.documentation * weights.ds +
    components.performance * weights.ps
  );
}

const AIS_NAMES = ["circularDependencyCount", "godClassCandidates", "aiAntiPatternCount"];

export function legacyComponentStatus(metrics: LegacyMetric[]): Record<keyof LegacyComponents, "MEASURED" | "DEFAULTED"> {
  const measured = new Set<string>();
  for (const metric of metrics) {
    const def = Object.prototype.hasOwnProperty.call(LEGACY_SIGNALS, metric.name) ? LEGACY_SIGNALS[metric.name] : undefined;
    if (def) measured.add(def.component);
  }
  const status = (c: string) => (measured.has(c) ? "MEASURED" : "DEFAULTED") as "MEASURED" | "DEFAULTED";
  return {
    maintainability: status("maintainability"),
    architecturalIntegrity: metrics.some((m) => AIS_NAMES.includes(m.name)) ? "MEASURED" : "DEFAULTED",
    security: status("security"),
    testing: status("testing"),
    documentation: status("documentation"),
    performance: status("performance"),
  };
}
