import type { ComponentScores, RawMetric, WeightProfileWeights } from "./scoring.service";
import type { ComponentStatus } from "./score-honesty";
import { definitionFor, normaliseWith } from "./signal-definitions";
import { AGGREGATE_AIS_METHOD_ID, AGGREGATE_COMPONENT_METHOD_ID, METHOD_REGISTRY, SCORE_METHOD_ID, normalizerMethodId } from "./method-registry";

// The derivation tree (traceability spec 5 and 7): scoring returns its own working, and the trace is a serialisation
// of it. The scoring functions in scoring.service.ts are thin wrappers over this, so there is still one engine and the
// derivation cannot describe a calculation the score did not use. Everything here is plain data and JSON-serialisable.
//
// Nothing in this file changes a score: the arithmetic is the same operations in the same order as before the
// derivation existed, which scoring.derivation.test.ts and the existing scoring tests pin.

// Flags on a normalised signal (spec 6.1). They say how much the number can be trusted to discriminate.
//  CLAMPED_LOW / CLAMPED_HIGH: the formula went below 0 or above 100 and was cut to the range.
//  IN_GRACE_ZONE: the value is within the threshold below which the signal scores 100 regardless.
//  SATURATED: the score is 100, so a better value would not raise it ("no information above this level").
export type SignalFlag = "CLAMPED_LOW" | "CLAMPED_HIGH" | "IN_GRACE_ZONE" | "SATURATED";

export interface SignalDerivation {
  name: string;
  component: string;
  methodId: string;
  raw: number;
  /** The formula's value before it was clamped to 0-100. */
  unclamped: number;
  normalised: number;
  flags: SignalFlag[];
}

export type ComponentKey = keyof ComponentScores;

export interface PenaltyTerm {
  name: string;
  count: number;
  perUnit: number;
  points: number;
}

export interface ComponentDerivation {
  component: ComponentKey;
  methodId: string;
  /** MEASURED when something measured it, DEFAULTED when a constant stood in for it. */
  status: ComponentStatus;
  value: number;
  /** Names of the signals that fed an averaged component, in the order they were scored. */
  signals: string[];
  /** For Architectural Integrity: the penalty terms. */
  penalties?: PenaltyTerm[];
  /** Why the value is a constant, when status is DEFAULTED. */
  defaultedReason?: string;
}

export interface WeightedComponent extends ComponentDerivation {
  weight: number;
  contribution: number;
}

export interface ComponentsDerivation {
  methodSetHash: string;
  signals: SignalDerivation[];
  components: ComponentDerivation[];
  componentScores: ComponentScores;
  /** Metrics that no ECQS component uses (for example inputs to the companion indices). */
  ignored: string[];
}

export interface EvaluationDerivation extends Omit<ComponentsDerivation, "components"> {
  scoreMethodId: string;
  components: WeightedComponent[];
  weights: WeightProfileWeights;
  total: number;
}

const COMPONENT_ORDER: ComponentKey[] = ["maintainability", "architecturalIntegrity", "security", "testing", "documentation", "performance"];

const WEIGHT_KEY: Record<ComponentKey, keyof WeightProfileWeights> = {
  maintainability: "ms",
  architecturalIntegrity: "ais",
  security: "ss",
  testing: "ts",
  documentation: "ds",
  performance: "ps",
};

export const AIS_METRIC_NAMES = ["circularDependencyCount", "godClassCandidates", "aiAntiPatternCount"] as const;
const NEUTRAL_DEFAULT = 70;

function clamp(value: number, min = 0, max = 100): number {
  return Math.min(max, Math.max(min, value));
}

function firstValue(metrics: RawMetric[], name: string): number {
  return metrics.find((m) => m.name === name)?.value ?? 0;
}

function flagsFor(name: string, raw: number, unclamped: number, normalised: number): SignalFlag[] {
  const flags: SignalFlag[] = [];
  if (unclamped < 0) flags.push("CLAMPED_LOW");
  if (unclamped > 100) flags.push("CLAMPED_HIGH");
  const spec = definitionFor(name)?.normaliser;
  if (spec?.kind === "gracePenalty" && raw <= spec.grace) flags.push("IN_GRACE_ZONE");
  if (normalised === 100) flags.push("SATURATED");
  return flags;
}

// Signals -> component scores. Components do not depend on the weights, so this stage is separate from weighting.
export function deriveComponents(metrics: RawMetric[]): ComponentsDerivation {
  const signals: SignalDerivation[] = [];
  const ignored: string[] = [];
  const sums = new Map<ComponentKey, { total: number; count: number; names: string[] }>();

  for (const metric of metrics) {
    const def = definitionFor(metric.name);
    if (!def) {
      if (!(AIS_METRIC_NAMES as readonly string[]).includes(metric.name)) ignored.push(metric.name);
      continue;
    }
    const { unclamped, score } = normaliseWith(def.normaliser, metric.value);
    signals.push({
      name: metric.name,
      component: def.component,
      methodId: normalizerMethodId(metric.name),
      raw: metric.value,
      unclamped,
      normalised: score,
      flags: flagsFor(metric.name, metric.value, unclamped, score),
    });
    const entry = sums.get(def.component) ?? { total: 0, count: 0, names: [] };
    entry.total += score;
    entry.count += 1;
    entry.names.push(metric.name);
    sums.set(def.component, entry);
  }

  const averaged = (component: ComponentKey): ComponentDerivation => {
    const entry = sums.get(component);
    if (!entry || entry.count === 0) {
      return {
        component,
        methodId: AGGREGATE_COMPONENT_METHOD_ID,
        status: "DEFAULTED",
        value: NEUTRAL_DEFAULT,
        signals: [],
        defaultedReason: "No signal measured this component, so the neutral default of 70 was used",
      };
    }
    return { component, methodId: AGGREGATE_COMPONENT_METHOD_ID, status: "MEASURED", value: entry.total / entry.count, signals: entry.names };
  };

  const circular = firstValue(metrics, "circularDependencyCount");
  const god = firstValue(metrics, "godClassCandidates");
  const antiPatterns = firstValue(metrics, "aiAntiPatternCount");
  const penalty = circular * 10 + god * 15 + antiPatterns * 8;
  const aisMeasured = metrics.some((m) => (AIS_METRIC_NAMES as readonly string[]).includes(m.name));
  const ais: ComponentDerivation = {
    component: "architecturalIntegrity",
    methodId: AGGREGATE_AIS_METHOD_ID,
    status: aisMeasured ? "MEASURED" : "DEFAULTED",
    value: clamp(100 - penalty),
    signals: [],
    penalties: [
      { name: "circularDependencyCount", count: circular, perUnit: 10, points: circular * 10 },
      { name: "godClassCandidates", count: god, perUnit: 15, points: god * 15 },
      { name: "aiAntiPatternCount", count: antiPatterns, perUnit: 8, points: antiPatterns * 8 },
    ],
    ...(aisMeasured ? {} : { defaultedReason: "No architecture counts were supplied, so no penalty was applied and the component is 100" }),
  };

  const byComponent: Record<ComponentKey, ComponentDerivation> = {
    maintainability: averaged("maintainability"),
    architecturalIntegrity: ais,
    security: averaged("security"),
    testing: averaged("testing"),
    documentation: averaged("documentation"),
    performance: averaged("performance"),
  };
  const components = COMPONENT_ORDER.map((c) => byComponent[c]);
  const componentScores = Object.fromEntries(COMPONENT_ORDER.map((c) => [c, byComponent[c].value])) as unknown as ComponentScores;

  return { methodSetHash: METHOD_REGISTRY.methodSetHash, signals, components, componentScores, ignored };
}

// The one formula for the total: sum of weight times component score. computeEcqs and the derivation both call it.
export function weightedTotal(components: ComponentScores, weights: WeightProfileWeights): number {
  return (
    components.maintainability * weights.ms +
    components.architecturalIntegrity * weights.ais +
    components.security * weights.ss +
    components.testing * weights.ts +
    components.documentation * weights.ds +
    components.performance * weights.ps
  );
}

// Weighting stage: contribution = weight * component score, and the total.
export function applyWeights(derivation: ComponentsDerivation, weights: WeightProfileWeights): EvaluationDerivation {
  const components: WeightedComponent[] = derivation.components.map((c) => {
    const weight = weights[WEIGHT_KEY[c.component]];
    return { ...c, weight, contribution: c.value * weight };
  });
  return {
    methodSetHash: derivation.methodSetHash,
    signals: derivation.signals,
    componentScores: derivation.componentScores,
    ignored: derivation.ignored,
    scoreMethodId: SCORE_METHOD_ID,
    components,
    weights,
    total: weightedTotal(derivation.componentScores, weights),
  };
}

export function deriveEvaluation(metrics: RawMetric[], weights: WeightProfileWeights): EvaluationDerivation {
  return applyWeights(deriveComponents(metrics), weights);
}

export function componentStatusOf(derivation: Pick<ComponentsDerivation, "components">): Record<ComponentKey, ComponentStatus> {
  return Object.fromEntries(derivation.components.map((c) => [c.component, c.status])) as Record<ComponentKey, ComponentStatus>;
}
