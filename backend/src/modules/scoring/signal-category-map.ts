import { SIGNAL_DEFINITIONS, normaliseWith, type EcqsComponent } from "./signal-definitions";

export type { EcqsComponent };

interface SignalDef {
  component: Exclude<EcqsComponent, "architecturalIntegrity">;
  /** Normalises a raw metric value onto the common 0-100 "higher is better" scale. */
  toScore: (value: number) => number;
}

// Maps each raw `Metric.name` to the ECQS component it feeds and how to normalise it onto a 0-100 "higher is better"
// scale (spec §9 thresholds). The thresholds themselves now live in signal-definitions.ts as data, which the method
// registry also reads; this map is the lookup the scoring code has always used, built from that table, so callers are
// unchanged. Architectural Integrity (AIS) is deliberately excluded here: it's penalty-based, not a weighted average of
// normalised signals (spec §9.3/§10.4) and is computed in derivation.ts from its own raw counts.
export const SIGNAL_CATEGORY_MAP: Record<string, SignalDef> = Object.fromEntries(
  SIGNAL_DEFINITIONS.map((def) => [def.name, { component: def.component, toScore: (value: number) => normaliseWith(def.normaliser, value).score }])
);

export function categoryOf(metricName: string): EcqsComponent | null {
  return SIGNAL_CATEGORY_MAP[metricName]?.component ?? null;
}

export function normaliseMetric(metricName: string, value: number): number | null {
  const def = SIGNAL_CATEGORY_MAP[metricName];
  return def ? def.toScore(value) : null;
}
