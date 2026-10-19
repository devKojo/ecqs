import { describe, it, expect } from "vitest";
import { computeComponentScores, computeEcqs, computeMci, computeTdri, computePri } from "./scoring.service";

const BALANCED_WEIGHTS = { ms: 0.25, ais: 0.2, ss: 0.2, ts: 0.15, ds: 0.1, ps: 0.1 };

describe("computeComponentScores", () => {
  it("averages normalised signals within a category", () => {
    const scores = computeComponentScores([
      { name: "eslintErrorDensity", value: 0 },
      { name: "aiQualityScore", value: 90 },
      { name: "docCoveragePercent", value: 80 },
      { name: "testToCodeRatio", value: 0.5 },
      { name: "avgCyclomaticComplexity", value: 5 },
    ]);

    expect(scores.maintainability).toBeCloseTo((100 + 90) / 2, 5);
    expect(scores.documentation).toBe(80);
    expect(scores.testing).toBe(100);
    expect(scores.performance).toBe(100);
  });

  it("folds the API-hazard penalty into the security average", () => {
    const clean = computeComponentScores([
      { name: "secretsFound", value: 0 },
      { name: "apiHazardPenalty", value: 0 },
    ]);
    const hazardous = computeComponentScores([
      { name: "secretsFound", value: 0 },
      { name: "apiHazardPenalty", value: 40 },
    ]);

    expect(clean.security).toBe(100);
    expect(hazardous.security).toBe((100 + 60) / 2);
  });

  it("clamps the API-hazard penalty so the signal never goes below 0", () => {
    expect(computeComponentScores([{ name: "apiHazardPenalty", value: 250 }]).security).toBe(0);
  });

  it("defaults a category to a neutral 70 when no applicable signals are present", () => {
    const scores = computeComponentScores([]);
    expect(scores.maintainability).toBe(70);
    expect(scores.documentation).toBe(70);
  });

  it("computes AIS as a penalty subtraction, not a weighted average", () => {
    const scores = computeComponentScores([
      { name: "circularDependencyCount", value: 2 },
      { name: "godClassCandidates", value: 1 },
      { name: "aiAntiPatternCount", value: 1 },
    ]);
    // 100 - (2*10) - (1*15) - (1*8) = 57
    expect(scores.architecturalIntegrity).toBe(57);
  });

  it("floors AIS at 0", () => {
    const scores = computeComponentScores([{ name: "circularDependencyCount", value: 20 }]);
    expect(scores.architecturalIntegrity).toBe(0);
  });
});

describe("computeEcqs", () => {
  it("applies the ECQS weighted-sum formula", () => {
    const components = {
      maintainability: 80,
      architecturalIntegrity: 90,
      security: 70,
      testing: 60,
      documentation: 50,
      performance: 40,
    };
    const expected = 80 * 0.25 + 90 * 0.2 + 70 * 0.2 + 60 * 0.15 + 50 * 0.1 + 40 * 0.1;
    expect(computeEcqs(components, BALANCED_WEIGHTS)).toBeCloseTo(expected, 5);
  });
});

describe("research metrics", () => {
  it("computeMci stays within 0-100", () => {
    const mci = computeMci([{ name: "avgCyclomaticComplexity", value: 5 }, { name: "avgFunctionLength", value: 20 }]);
    expect(mci).toBeGreaterThanOrEqual(0);
    expect(mci).toBeLessThanOrEqual(100);
  });

  it("computeTdri is 0 for a clean analysis", () => {
    expect(computeTdri([])).toBe(0);
  });

  it("computeTdri accumulates hours from excess complexity, duplication, and violations", () => {
    const tdri = computeTdri([
      { name: "functionsOverThreshold", value: 2 },
      { name: "duplicationPercent", value: 10 },
      { name: "owaspFindingsCount", value: 1 },
    ]);
    expect(tdri).toBeCloseTo(2 * 2 + 10 * 0.5 + 1 * 1.5, 5);
  });

  it("computePri applies the PRI weighted formula", () => {
    const components = {
      maintainability: 0,
      architecturalIntegrity: 0,
      security: 80,
      testing: 60,
      documentation: 0,
      performance: 0,
    };
    const pri = computePri(components, [
      { name: "errorHandlingCoveragePercent", value: 90 },
      { name: "loggingCoveragePercent", value: 50 },
    ]);
    expect(pri).toBeCloseTo(80 * 0.35 + 60 * 0.3 + 90 * 0.2 + 50 * 0.15, 5);
  });
});
