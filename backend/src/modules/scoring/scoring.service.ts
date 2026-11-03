import type { ComponentStatus } from "./score-honesty";
import { componentStatusOf, deriveComponents, weightedTotal } from "./derivation";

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

// Component scores. The calculation lives in derivation.ts, which also records its working (the derivation tree the
// trace is built from); this wrapper keeps the signature every caller already uses, so there is one engine and one
// answer. AIS (spec §9.3/§10.4) is 100 - (CircularDeps*10) - (GodClassCount*15) - (AntiPatternCount*8), floored at 0;
// the layer-violation term is always 0 because no architecture-layer map is collected. An averaged component with no
// signal takes the neutral default of 70.
export function computeComponentScores(metrics: RawMetric[]): ComponentScores {
  return deriveComponents(metrics).componentScores;
}

// Which components actually had a signal behind them for these metrics, versus falling back to a constant
// (70 for an averaged component with no signals, 100 for AIS with no architecture counts). Read from the same
// derivation as the scores, so the two cannot drift; it does not change any score.
export function computeComponentStatus(metrics: RawMetric[]): Record<keyof ComponentScores, ComponentStatus> {
  return componentStatusOf(deriveComponents(metrics));
}

export function computeEcqs(components: ComponentScores, weights: WeightProfileWeights): number {
  return weightedTotal(components, weights);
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
