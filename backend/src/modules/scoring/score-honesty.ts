import type { ComponentScores, WeightProfileWeights } from "./scoring.service";

// Measurement status of one ECQS component (traceability spec 10.1, the subset Phase A needs).
export type ComponentStatus = "MEASURED" | "DEFAULTED";

export interface ScoreHonesty {
  /** Component -> whether any signal measured it, or a fixed constant stood in for it. */
  componentStatus: Record<keyof ComponentScores, ComponentStatus>;
  /** Share of the profile weight (0-1) that sits on measured components. */
  measuredWeightShare: number;
  /** 1 - measuredWeightShare. */
  defaultedWeightShare: number;
  /** Lowest and highest score the input could have had, given the defaulted components could be anything 0-100. */
  scoreInterval: { low: number; high: number };
  /** Score over measured components only, weights renormalised; null when nothing was measured. */
  measuredScore: number | null;
  scoreStatus: "COMPLETE" | "INCOMPLETE";
}

const WEIGHT_KEY: Record<keyof ComponentScores, keyof WeightProfileWeights> = {
  maintainability: "ms",
  architecturalIntegrity: "ais",
  security: "ss",
  testing: "ts",
  documentation: "ds",
  performance: "ps",
};

// Pure: derives the honesty figures from component statuses, scores and weights (traceability spec 10.4).
export function computeScoreHonesty(
  componentStatus: Record<keyof ComponentScores, ComponentStatus>,
  components: ComponentScores,
  weights: WeightProfileWeights
): ScoreHonesty {
  let measuredShare = 0;
  let lowerPoints = 0;
  for (const key of Object.keys(WEIGHT_KEY) as (keyof ComponentScores)[]) {
    if (componentStatus[key] !== "MEASURED") continue;
    const w = weights[WEIGHT_KEY[key]];
    measuredShare += w;
    lowerPoints += w * components[key];
  }
  const defaultedShare = Math.max(0, 1 - measuredShare);
  return {
    componentStatus,
    measuredWeightShare: measuredShare,
    defaultedWeightShare: defaultedShare,
    scoreInterval: { low: lowerPoints, high: lowerPoints + 100 * defaultedShare },
    measuredScore: measuredShare > 0 ? lowerPoints / measuredShare : null,
    scoreStatus: defaultedShare > 1e-9 ? "INCOMPLETE" : "COMPLETE",
  };
}
