import { describe, expect, it } from "vitest";
import { deriveEvaluation } from "./derivation";
import { computeComponentScores, computeComponentStatus, computeEcqs, type RawMetric } from "./scoring.service";
import { LEGACY_SIGNALS, legacyComponentScores, legacyComponentStatus, legacyEcqs } from "./legacy-scoring.testkit";

// Deterministic PRNG (mulberry32) so a failure is reproducible from its seed.
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NAMES = [...Object.keys(LEGACY_SIGNALS), "circularDependencyCount", "godClassCandidates", "aiAntiPatternCount", "loggingCoveragePercent", "errorHandlingCoveragePercent", "notARealMetric"];

function randomValue(next: () => number): number {
  const r = next();
  if (r < 0.15) return 0;
  if (r < 0.35) return Math.floor(next() * 10);
  if (r < 0.55) return Math.round(next() * 10000) / 100;
  if (r < 0.7) return next() * 100;
  if (r < 0.8) return -next() * 50;
  if (r < 0.9) return next() * 1000;
  return Math.round(next() * 40) / 4;
}

function randomMetrics(next: () => number): RawMetric[] {
  const count = Math.floor(next() * 22);
  return Array.from({ length: count }, () => ({ name: NAMES[Math.floor(next() * NAMES.length)]!, value: randomValue(next) }));
}

describe("scoring is bit-identical to the pre-derivation implementation", () => {
  it("matches the legacy component scores, status and total over 3,000 random metric sets", () => {
    const next = rng(20261103);
    for (let i = 0; i < 3000; i++) {
      const metrics = randomMetrics(next);
      // Weights need not sum to 1: the total must match the legacy formula whatever they are.
      const weights = { ms: next(), ais: next(), ss: next(), ts: next(), ds: next(), ps: next() };

      const legacy = legacyComponentScores(metrics);
      const derived = deriveEvaluation(metrics, weights);
      for (const key of Object.keys(legacy) as (keyof typeof legacy)[]) {
        expect(Object.is(derived.componentScores[key], legacy[key]), `metrics #${i} ${key}: ${derived.componentScores[key]} vs ${legacy[key]}`).toBe(true);
      }
      expect(Object.is(derived.total, legacyEcqs(legacy, weights)), `metrics #${i} total`).toBe(true);

      expect(computeComponentScores(metrics)).toEqual(legacy);
      expect(Object.is(computeEcqs(computeComponentScores(metrics), weights), legacyEcqs(legacy, weights))).toBe(true);
      expect(computeComponentStatus(metrics)).toEqual(legacyComponentStatus(metrics));
    }
  });

  it("matches on the empty input and on a metric that appears twice", () => {
    expect(computeComponentScores([])).toEqual(legacyComponentScores([]));
    const twice: RawMetric[] = [
      { name: "docCoveragePercent", value: 100 },
      { name: "docCoveragePercent", value: 0 },
      { name: "godClassCandidates", value: 1 },
      { name: "godClassCandidates", value: 99 },
    ];
    expect(computeComponentScores(twice)).toEqual(legacyComponentScores(twice));
  });
});
