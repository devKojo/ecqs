// Display helpers for weighting profiles. Weights are stored as fractions that sum to 1 (0.35 = 35 %).

export type WeightMap = { ms: number; ais: number; ss: number; ts: number; ds: number; ps: number };

export const WEIGHT_KEYS = ["ms", "ais", "ss", "ts", "ds", "ps"] as const;
export type WeightKey = (typeof WEIGHT_KEYS)[number];

export const WEIGHT_LABELS: Record<WeightKey, string> = {
  ms: "Maintainability",
  ais: "Architectural Integrity",
  ss: "Security",
  ts: "Testing",
  ds: "Documentation",
  ps: "Performance",
};

// 0.35 -> "35%", 0.125 -> "12.5%", 0 -> "0%". One decimal at most, never a trailing ".0", so a profile with a
// fractional weight isn't silently shown rounded to a different number.
export function formatWeightPercent(weight: number): string {
  return `${Number((weight * 100).toFixed(1))}%`;
}

export function weightsTotalPercent(weights: WeightMap): number {
  return Number(WEIGHT_KEYS.reduce((sum, key) => sum + weights[key] * 100, 0).toFixed(1));
}

// The server accepts a total within 0.01 of 1 (i.e. 1 percentage point); flag anything visibly off 100.
export function weightsTotalIsValid(weights: WeightMap): boolean {
  return Math.abs(weightsTotalPercent(weights) - 100) < 0.5;
}
