export type EcqsComponent = "maintainability" | "architecturalIntegrity" | "security" | "testing" | "documentation" | "performance";

function clamp(value: number, min = 0, max = 100): number {
  return Math.min(max, Math.max(min, value));
}

interface SignalDef {
  component: Exclude<EcqsComponent, "architecturalIntegrity">;
  /** Normalises a raw metric value onto the common 0-100 "higher is better" scale. */
  toScore: (value: number) => number;
}

// Maps each raw `Metric.name` to the ECQS component it feeds and how to
// normalise it onto a 0-100 "higher is better" scale (spec §9 thresholds).
// Architectural Integrity (AIS) is deliberately excluded here — it's
// penalty-based, not a weighted average of normalised signals (spec §9.3/§10.4)
// and is computed directly in scoring.service.ts from its own raw counts.
export const SIGNAL_CATEGORY_MAP: Record<string, SignalDef> = {
  // Maintainability (spec §9.2)
  eslintErrorDensity: { component: "maintainability", toScore: (v) => clamp(100 - v * 20) },
  eslintWarningDensity: { component: "maintainability", toScore: (v) => clamp(100 - v * 10) },
  duplicationPercent: { component: "maintainability", toScore: (v) => clamp(100 - v * 10) },
  avgFunctionLength: { component: "maintainability", toScore: (v) => clamp(100 - Math.max(0, v - 25) * 2) },
  avgAfferentCoupling: { component: "maintainability", toScore: (v) => clamp(100 - Math.max(0, v - 8) * 10) },
  avgEfferentCoupling: { component: "maintainability", toScore: (v) => clamp(100 - Math.max(0, v - 8) * 10) },
  aiQualityScore: { component: "maintainability", toScore: (v) => clamp(v) },

  // Security (spec §9.4)
  secretsFound: { component: "security", toScore: (v) => (v > 0 ? 0 : 100) },
  owaspFindingsCount: { component: "security", toScore: (v) => clamp(100 - v * 20) },
  // Already a 0-100 penalty (severity-weighted points from api-hazards.ts), so it maps 1:1.
  apiHazardPenalty: { component: "security", toScore: (v) => clamp(100 - v) },
  dependencyVulnCriticalCount: { component: "security", toScore: (v) => clamp(100 - v * 50) },
  dependencyVulnHighCount: { component: "security", toScore: (v) => clamp(100 - v * 20) },
  dependencyVulnMediumCount: { component: "security", toScore: (v) => clamp(100 - v * 5) },

  // Testing (spec §9.5)
  testToCodeRatio: { component: "testing", toScore: (v) => clamp((v / 0.5) * 100) },
  dynamicAnalysisSuccess: { component: "testing", toScore: (v) => clamp(v) },

  // Documentation (spec §9.6)
  docCoveragePercent: { component: "documentation", toScore: (v) => clamp(v) },

  // Performance (spec §9.1 proxy)
  avgCyclomaticComplexity: { component: "performance", toScore: (v) => clamp(100 - Math.max(0, v - 10) * 6.67) },
};

export function categoryOf(metricName: string): EcqsComponent | null {
  return SIGNAL_CATEGORY_MAP[metricName]?.component ?? null;
}

export function normaliseMetric(metricName: string, value: number): number | null {
  const def = SIGNAL_CATEGORY_MAP[metricName];
  return def ? def.toScore(value) : null;
}
