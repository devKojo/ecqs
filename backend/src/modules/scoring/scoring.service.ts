import { categoryOf, normaliseMetric, type EcqsComponent } from "./signal-category-map";
import type { ComponentStatus } from "./score-honesty";

export interface RawMetric {
  name: string;
  value: number;
}

export interface ComponentScores {
  maintainability: number;
  architecturalIntegrity: number;
  security: number;
  testing: number;
  documentation: number;
  performance: number;
}

export interface WeightProfileWeights {
  ms: number;
  ais: number;
  ss: number;
  ts: number;
  ds: number;
  ps: number;
}

function clamp(value: number, min = 0, max = 100): number {
  return Math.min(max, Math.max(min, value));
}

function getMetric(metrics: RawMetric[], name: string, fallback = 0): number {
  return metrics.find((m) => m.name === name)?.value ?? fallback;
}

// AIS (spec §9.3/§10.4): AIS = 100 - (LayerViolations*5) - (CircularDeps*10)
// - (GodClassCount*15) - (AntiPatternCount*8), floored at 0. Layer-violation
// detection requires a declared architecture-layer map, which this app does
// not collect, so that term is always 0 here (documented limitation, not a
// silently-dropped penalty).
function computeArchitecturalIntegrity(metrics: RawMetric[]): number {
  const circularDeps = getMetric(metrics, "circularDependencyCount");
  const godClasses = getMetric(metrics, "godClassCandidates");
  const antiPatterns = getMetric(metrics, "aiAntiPatternCount");

  const penalty = circularDeps * 10 + godClasses * 15 + antiPatterns * 8;
  return clamp(100 - penalty);
}

export function computeComponentScores(metrics: RawMetric[]): ComponentScores {
  const sums: Record<Exclude<EcqsComponent, "architecturalIntegrity">, { total: number; count: number }> = {
    maintainability: { total: 0, count: 0 },
    security: { total: 0, count: 0 },
    testing: { total: 0, count: 0 },
    documentation: { total: 0, count: 0 },
    performance: { total: 0, count: 0 },
  };

  for (const metric of metrics) {
    const category = categoryOf(metric.name);
    if (!category || category === "architecturalIntegrity") continue;
    const score = normaliseMetric(metric.name, metric.value);
    if (score === null) continue;
    sums[category].total += score;
    sums[category].count += 1;
  }

  const average = (key: Exclude<EcqsComponent, "architecturalIntegrity">) =>
    sums[key].count === 0 ? 70 : sums[key].total / sums[key].count; // 70 = neutral default when a category has no applicable signals (e.g. a non-JS/TS sample)

  return {
    maintainability: average("maintainability"),
    architecturalIntegrity: computeArchitecturalIntegrity(metrics),
    security: average("security"),
    testing: average("testing"),
    documentation: average("documentation"),
    performance: average("performance"),
  };
}

const AIS_METRIC_NAMES = ["circularDependencyCount", "godClassCandidates", "aiAntiPatternCount"];

// Which components actually had a signal behind them for these metrics, versus falling back to a constant
// (70 for an averaged component with no signals, 100 for AIS with no architecture counts). Mirrors
// computeComponentScores exactly so the two cannot drift; it does not change any score.
export function computeComponentStatus(metrics: RawMetric[]): Record<keyof ComponentScores, ComponentStatus> {
  const measured = new Set<EcqsComponent>();
  for (const metric of metrics) {
    const category = categoryOf(metric.name);
    if (category && category !== "architecturalIntegrity" && normaliseMetric(metric.name, metric.value) !== null) measured.add(category);
  }
  const hasAis = metrics.some((m) => AIS_METRIC_NAMES.includes(m.name));
  const status = (c: EcqsComponent): ComponentStatus => (measured.has(c) ? "MEASURED" : "DEFAULTED");
  return {
    maintainability: status("maintainability"),
    architecturalIntegrity: hasAis ? "MEASURED" : "DEFAULTED",
    security: status("security"),
    testing: status("testing"),
    documentation: status("documentation"),
    performance: status("performance"),
  };
}

export function computeEcqs(components: ComponentScores, weights: WeightProfileWeights): number {
  return (
    components.maintainability * weights.ms +
    components.architecturalIntegrity * weights.ais +
    components.security * weights.ss +
    components.testing * weights.ts +
    components.documentation * weights.ds +
    components.performance * weights.ps
  );
}

// MCI (spec §10.4): (MI_normalised * 0.4) + ((1 - DuplicationRate) * 0.3) + (LCOM_score * 0.3)
// MI is approximated without the Halstead Volume term (no token-level
// operator/operand counter exists in this codebase) using cyclomatic
// complexity and average function length as size/complexity proxies instead.
// LCOM_score is approximated from efferent coupling (no full class
// method-graph connected-component analysis is performed). Both
// approximations are documented deviations from the spec's exact formulas.
export function computeMci(metrics: RawMetric[]): number {
  const avgCC = getMetric(metrics, "avgCyclomaticComplexity", 5);
  const avgFnLength = getMetric(metrics, "avgFunctionLength", 20);
  const duplicationPercent = getMetric(metrics, "duplicationPercent");
  const avgEfferentCoupling = getMetric(metrics, "avgEfferentCoupling");

  const miApprox = 171 - 0.23 * avgCC - 16.2 * Math.log(Math.max(avgFnLength, 1));
  const miNormalised = clamp(miApprox) / 100;
  const duplicationRate = clamp(duplicationPercent) / 100;
  const lcomScore = clamp(100 - avgEfferentCoupling * 5) / 100;

  return (miNormalised * 0.4 + (1 - duplicationRate) * 0.3 + lcomScore * 0.3) * 100;
}

// TDRI (spec §10.4): expressed in engineering-hours. The per-unit hour
// constants below are illustrative SQALE-style estimates (matching the
// spec's framing, e.g. "180 hours attributable to duplication") and are NOT
// calibrated against a real historical cost dataset.
export function computeTdri(metrics: RawMetric[]): number {
  const functionsOverThreshold = getMetric(metrics, "functionsOverThreshold");
  const duplicationPercent = getMetric(metrics, "duplicationPercent");
  const owaspFindings = getMetric(metrics, "owaspFindingsCount");
  const secretsFound = getMetric(metrics, "secretsFound");
  const circularDeps = getMetric(metrics, "circularDependencyCount");
  const godClasses = getMetric(metrics, "godClassCandidates");

  const ccExcessHours = functionsOverThreshold * 2;
  const duplicationRemediationHours = duplicationPercent * 0.5;
  const violationFixHours = (owaspFindings + secretsFound + circularDeps + godClasses) * 1.5;

  return ccExcessHours + duplicationRemediationHours + violationFixHours;
}

// PRI (spec §10.4): (SS*0.35) + (TS*0.30) + (ErrorHandlingCoverage*0.20) + (LoggingCoverage*0.15)
export function computePri(components: ComponentScores, metrics: RawMetric[]): number {
  const errorHandlingCoverage = getMetric(metrics, "errorHandlingCoveragePercent", 100);
  const loggingCoverage = getMetric(metrics, "loggingCoveragePercent", 100);

  return components.security * 0.35 + components.testing * 0.3 + errorHandlingCoverage * 0.2 + loggingCoverage * 0.15;
}
