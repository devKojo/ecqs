import { describe, expect, it } from "vitest";
import { computeScoreHonesty, type ComponentStatus } from "./score-honesty";
import { computeComponentScores, computeComponentStatus, computeEcqs, type ComponentScores, type RawMetric, type WeightProfileWeights } from "./scoring.service";

const BALANCED: WeightProfileWeights = { ms: 0.25, ais: 0.2, ss: 0.2, ts: 0.15, ds: 0.1, ps: 0.1 };
const SECURITY_CRITICAL: WeightProfileWeights = { ms: 0.2, ais: 0.25, ss: 0.35, ts: 0.1, ds: 0.05, ps: 0.05 };
const STARTUP: WeightProfileWeights = { ms: 0.2, ais: 0.15, ss: 0.25, ts: 0.3, ds: 0.05, ps: 0.05 };
const LEGACY: WeightProfileWeights = { ms: 0.35, ais: 0.3, ss: 0.1, ts: 0.2, ds: 0.05, ps: 0 };

// What the Workspace emits for a snippet: no testing signal, no architecture counts passed in.
const SNIPPET_STATUS: Record<keyof ComponentScores, ComponentStatus> = {
  maintainability: "MEASURED",
  architecturalIntegrity: "DEFAULTED",
  security: "MEASURED",
  testing: "DEFAULTED",
  documentation: "MEASURED",
  performance: "MEASURED",
};

function components(measured: number): ComponentScores {
  return { maintainability: measured, architecturalIntegrity: 100, security: measured, testing: 70, documentation: measured, performance: measured };
}

describe("computeScoreHonesty (spec Appendix C)", () => {
  // Floor, ceiling and measured share from the spec's Appendix C table, derived by scoring all-0 and all-100 inputs.
  it.each([
    ["Balanced / Research", BALANCED, 30.5, 95.5, 0.65],
    ["Security-Critical", SECURITY_CRITICAL, 32, 97, 0.65],
    ["Startup Velocity", STARTUP, 36, 91, 0.55],
    ["Legacy Modernisation", LEGACY, 44, 94, 0.5],
  ])("%s: floor, ceiling and measured weight share match Appendix C", (_name, weights, floor, ceiling, share) => {
    const low = computeScoreHonesty(SNIPPET_STATUS, components(0), weights);
    const high = computeScoreHonesty(SNIPPET_STATUS, components(100), weights);
    expect(low.measuredWeightShare).toBeCloseTo(share, 10);
    // The interval's low end counts only measured components, so add the constants to get the headline floor.
    expect(computeEcqs(components(0), weights)).toBeCloseTo(floor, 10);
    expect(computeEcqs(components(100), weights)).toBeCloseTo(ceiling, 10);
    expect(high.scoreInterval.low + 100 * high.defaultedWeightShare).toBeCloseTo(high.scoreInterval.high, 10);
  });

  it("KAT-003: Balanced, all measured components at 100 gives 95.5 and a 35 point interval", () => {
    const h = computeScoreHonesty(SNIPPET_STATUS, components(100), BALANCED);
    expect(computeEcqs(components(100), BALANCED)).toBeCloseTo(95.5, 10);
    expect(h.scoreInterval.high - h.scoreInterval.low).toBeCloseTo(35, 10);
    expect(h.scoreStatus).toBe("INCOMPLETE");
  });

  it("the headline score always lies inside the interval", () => {
    const comps = { ...components(80), maintainability: 60, security: 91.67, documentation: 50, performance: 73.32 };
    const h = computeScoreHonesty(SNIPPET_STATUS, comps, BALANCED);
    const score = computeEcqs(comps, BALANCED);
    expect(score).toBeGreaterThanOrEqual(h.scoreInterval.low - 1e-9);
    expect(score).toBeLessThanOrEqual(h.scoreInterval.high + 1e-9);
  });

  it("measuredScore is the measured-only score with weights renormalised", () => {
    const comps = components(80);
    const h = computeScoreHonesty(SNIPPET_STATUS, comps, BALANCED);
    expect(h.measuredScore).toBeCloseTo(80, 10);
  });

  it("is COMPLETE with no gap when every component is measured, and null measuredScore when none is", () => {
    const all = Object.fromEntries(Object.keys(SNIPPET_STATUS).map((k) => [k, "MEASURED"])) as Record<keyof ComponentScores, ComponentStatus>;
    expect(computeScoreHonesty(all, components(90), BALANCED).scoreStatus).toBe("COMPLETE");
    const none = Object.fromEntries(Object.keys(SNIPPET_STATUS).map((k) => [k, "DEFAULTED"])) as Record<keyof ComponentScores, ComponentStatus>;
    const h = computeScoreHonesty(none, components(90), BALANCED);
    expect(h.measuredScore).toBeNull();
    expect(h.measuredWeightShare).toBe(0);
  });
});

describe("computeComponentStatus", () => {
  const snippetMetrics: RawMetric[] = [
    { name: "eslintErrorDensity", value: 0 },
    { name: "duplicationPercent", value: 0 },
    { name: "docCoveragePercent", value: 100 },
    { name: "secretsFound", value: 0 },
    { name: "avgCyclomaticComplexity", value: 3 },
  ];

  it("reports AIS and TS as DEFAULTED for a Workspace snippet", () => {
    expect(computeComponentStatus(snippetMetrics)).toEqual(SNIPPET_STATUS);
  });

  it("agrees with computeComponentScores about which components fell back to a constant", () => {
    const scores = computeComponentScores(snippetMetrics);
    const status = computeComponentStatus(snippetMetrics);
    expect(scores.testing).toBe(70);
    expect(status.testing).toBe("DEFAULTED");
    expect(scores.architecturalIntegrity).toBe(100);
    expect(status.architecturalIntegrity).toBe("DEFAULTED");
  });

  it("marks AIS and TS MEASURED when their inputs are present (Repo Analysis shape)", () => {
    const status = computeComponentStatus([...snippetMetrics, { name: "testToCodeRatio", value: 0.3 }, { name: "circularDependencyCount", value: 1 }]);
    expect(status.testing).toBe("MEASURED");
    expect(status.architecturalIntegrity).toBe("MEASURED");
  });
});
