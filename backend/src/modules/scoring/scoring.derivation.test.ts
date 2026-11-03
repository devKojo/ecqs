import { describe, expect, it } from "vitest";
import { applyWeights, componentStatusOf, deriveComponents, deriveEvaluation, weightedTotal } from "./derivation";
import { computeComponentScores, computeComponentStatus, computeEcqs, type RawMetric, type WeightProfileWeights } from "./scoring.service";
import { METHOD_REGISTRY, getMethod } from "./method-registry";

const BALANCED: WeightProfileWeights = { ms: 0.25, ais: 0.2, ss: 0.2, ts: 0.15, ds: 0.1, ps: 0.1 };
const SECURITY_CRITICAL: WeightProfileWeights = { ms: 0.2, ais: 0.25, ss: 0.35, ts: 0.1, ds: 0.05, ps: 0.05 };

// The illustrative metrics of the technical documentation's worked example (section 6.5) and the spec's KAT-001/002.
const WORKED_EXAMPLE: RawMetric[] = [
  { name: "eslintErrorDensity", value: 0.5 },
  { name: "eslintWarningDensity", value: 2 },
  { name: "duplicationPercent", value: 6 },
  { name: "avgFunctionLength", value: 40 },
  { name: "avgEfferentCoupling", value: 10 },
  { name: "avgAfferentCoupling", value: 4 },
  { name: "secretsFound", value: 0 },
  { name: "owaspFindingsCount", value: 1 },
  { name: "dependencyVulnCriticalCount", value: 0 },
  { name: "dependencyVulnHighCount", value: 1 },
  { name: "dependencyVulnMediumCount", value: 2 },
  { name: "apiHazardPenalty", value: 0 },
  { name: "testToCodeRatio", value: 0.3 },
  { name: "dynamicAnalysisSuccess", value: 100 },
  { name: "docCoveragePercent", value: 50 },
  { name: "avgCyclomaticComplexity", value: 14 },
  { name: "circularDependencyCount", value: 1 },
  { name: "godClassCandidates", value: 0 },
  { name: "aiAntiPatternCount", value: 1 },
];

// What a Workspace snippet supplies: no testing signal and no architecture counts.
const SNIPPET_AT = (value: number): RawMetric[] => [
  { name: "eslintErrorDensity", value: value === 100 ? 0 : 5 },
  { name: "secretsFound", value: value === 100 ? 0 : 1 },
  { name: "docCoveragePercent", value },
  { name: "avgCyclomaticComplexity", value: value === 100 ? 1 : 25 },
];

describe("known-answer cases (spec Appendix B)", () => {
  it("KAT-001: Balanced weights give 78.2320 with the implemented complexity slope of 6.67", () => {
    const d = deriveEvaluation(WORKED_EXAMPLE, BALANCED);
    const byComponent = Object.fromEntries(d.components.map((c) => [c.component, c]));
    expect(byComponent.maintainability!.value).toBeCloseTo(76.6667, 3);
    expect(byComponent.architecturalIntegrity!.value).toBe(82);
    expect(byComponent.security!.value).toBeCloseTo(91.6667, 3);
    expect(byComponent.testing!.value).toBe(80);
    expect(byComponent.documentation!.value).toBe(50);
    expect(byComponent.performance!.value).toBeCloseTo(73.32, 9);
    expect(d.total).toBeCloseTo(78.232, 3);
  });

  it("KAT-002: Security-Critical weights give 82.0827 on the same evidence", () => {
    expect(deriveEvaluation(WORKED_EXAMPLE, SECURITY_CRITICAL).total).toBeCloseTo(82.0827, 3);
  });

  it("KAT-003: a Workspace snippet scores between 30.5 and 95.5 under Balanced, because AIS and TS are constants", () => {
    expect(deriveEvaluation(SNIPPET_AT(100), BALANCED).total).toBeCloseTo(95.5, 9);
    // 25 on complexity scores 0 and 5 errors/100 LOC scores 0, a secret scores 0 and 0 documentation scores 0
    expect(deriveEvaluation(SNIPPET_AT(0), BALANCED).total).toBeCloseTo(30.5, 9);
  });
});

describe("the scoring functions are thin wrappers over the derivation", () => {
  const cases: [string, RawMetric[]][] = [
    ["worked example", WORKED_EXAMPLE],
    ["snippet at 100", SNIPPET_AT(100)],
    ["snippet at 0", SNIPPET_AT(0)],
    ["no metrics", []],
    ["duplicate and unmapped metrics", [...SNIPPET_AT(100), { name: "docCoveragePercent", value: 20 }, { name: "loggingCoveragePercent", value: 10 }]],
  ];

  it.each(cases)("%s: scores, status and total are bit-identical to the derivation", (_label, metrics) => {
    const d = deriveEvaluation(metrics, BALANCED);
    expect(computeComponentScores(metrics)).toEqual(d.componentScores);
    expect(computeComponentStatus(metrics)).toEqual(componentStatusOf(d));
    expect(Object.is(computeEcqs(computeComponentScores(metrics), BALANCED), d.total)).toBe(true);
    expect(Object.is(weightedTotal(d.componentScores, BALANCED), d.total)).toBe(true);
  });
});

describe("component derivation", () => {
  it("lists components in a fixed order", () => {
    expect(deriveComponents([]).components.map((c) => c.component)).toEqual(["maintainability", "architecturalIntegrity", "security", "testing", "documentation", "performance"]);
  });

  it("with no evidence, every averaged component is the neutral 70 and AIS is 100, all DEFAULTED", () => {
    const d = deriveComponents([]);
    expect(d.componentScores).toEqual({ maintainability: 70, architecturalIntegrity: 100, security: 70, testing: 70, documentation: 70, performance: 70 });
    for (const c of d.components) {
      expect(c.status).toBe("DEFAULTED");
      expect(c.defaultedReason).toBeTruthy();
    }
  });

  it("marks Testing and AIS DEFAULTED for a Workspace snippet, with the reason, and the rest MEASURED", () => {
    const d = deriveComponents(SNIPPET_AT(100));
    const status = componentStatusOf(d);
    expect(status).toEqual({ maintainability: "MEASURED", architecturalIntegrity: "DEFAULTED", security: "MEASURED", testing: "DEFAULTED", documentation: "MEASURED", performance: "MEASURED" });
    expect(d.components.find((c) => c.component === "testing")!.defaultedReason).toContain("70");
    expect(d.components.find((c) => c.component === "architecturalIntegrity")!.defaultedReason).toContain("100");
  });

  it("treats AIS as MEASURED as soon as any architecture count is supplied, even if it is zero", () => {
    const d = deriveComponents([{ name: "circularDependencyCount", value: 0 }]);
    const ais = d.components.find((c) => c.component === "architecturalIntegrity")!;
    expect(ais.status).toBe("MEASURED");
    expect(ais.value).toBe(100);
    expect(ais.defaultedReason).toBeUndefined();
  });

  it("records the AIS penalty terms", () => {
    const ais = deriveComponents(WORKED_EXAMPLE).components.find((c) => c.component === "architecturalIntegrity")!;
    expect(ais.penalties).toEqual([
      { name: "circularDependencyCount", count: 1, perUnit: 10, points: 10 },
      { name: "godClassCandidates", count: 0, perUnit: 15, points: 0 },
      { name: "aiAntiPatternCount", count: 1, perUnit: 8, points: 8 },
    ]);
    expect(ais.value).toBe(82);
  });

  it("floors AIS at 0", () => {
    expect(deriveComponents([{ name: "godClassCandidates", value: 20 }]).componentScores.architecturalIntegrity).toBe(0);
  });

  it("names the signals behind each averaged component, in the order they were scored", () => {
    const security = deriveComponents(WORKED_EXAMPLE).components.find((c) => c.component === "security")!;
    expect(security.signals).toEqual(["secretsFound", "owaspFindingsCount", "dependencyVulnCriticalCount", "dependencyVulnHighCount", "dependencyVulnMediumCount", "apiHazardPenalty"]);
  });

  it("keeps duplicate signals as separate entries, in input order", () => {
    const d = deriveComponents([
      { name: "docCoveragePercent", value: 100 },
      { name: "docCoveragePercent", value: 0 },
    ]);
    expect(d.signals.map((s) => s.normalised)).toEqual([100, 0]);
    expect(d.componentScores.documentation).toBe(50);
  });

  it("reports metrics no ECQS component uses as ignored, and does not report AIS inputs as ignored", () => {
    const d = deriveComponents([{ name: "loggingCoveragePercent", value: 10 }, { name: "godClassCandidates", value: 1 }, { name: "docCoveragePercent", value: 50 }]);
    expect(d.ignored).toEqual(["loggingCoveragePercent"]);
  });
});

describe("signal flags (spec 10.6)", () => {
  const flagsOf = (name: string, value: number) => deriveComponents([{ name, value }]).signals[0]!.flags;

  it("marks a perfect value SATURATED: a better one would not raise the score", () => {
    expect(flagsOf("eslintErrorDensity", 0)).toEqual(["SATURATED"]);
    expect(flagsOf("owaspFindingsCount", 0)).toEqual(["SATURATED"]);
  });

  it("marks values at or below a grace threshold IN_GRACE_ZONE and SATURATED (complexity 1 and 10 score the same)", () => {
    expect(flagsOf("avgCyclomaticComplexity", 1)).toEqual(["IN_GRACE_ZONE", "SATURATED"]);
    expect(flagsOf("avgCyclomaticComplexity", 10)).toEqual(["IN_GRACE_ZONE", "SATURATED"]);
    // just past the threshold the score is 99.93: no longer in the grace zone and no longer saturated
    expect(flagsOf("avgCyclomaticComplexity", 10.01)).toEqual([]);
  });

  it("marks a value beyond the zero point CLAMPED_LOW", () => {
    // 100 - 6 * 20 = -20, cut to 0
    const s = deriveComponents([{ name: "eslintErrorDensity", value: 6 }]).signals[0]!;
    expect(s.unclamped).toBe(-20);
    expect(s.normalised).toBe(0);
    expect(s.flags).toEqual(["CLAMPED_LOW"]);
  });

  it("marks a value above 100 on an identity signal CLAMPED_HIGH and SATURATED", () => {
    const s = deriveComponents([{ name: "docCoveragePercent", value: 120 }]).signals[0]!;
    expect(s.unclamped).toBe(120);
    expect(s.flags).toEqual(["CLAMPED_HIGH", "SATURATED"]);
  });

  it("leaves a mid-range value unflagged", () => {
    expect(flagsOf("avgCyclomaticComplexity", 14)).toEqual([]);
    expect(flagsOf("docCoveragePercent", 50)).toEqual([]);
  });
});

describe("weighting stage", () => {
  it("contributions are weight times component score and sum to the total", () => {
    const d = deriveEvaluation(WORKED_EXAMPLE, BALANCED);
    for (const c of d.components) expect(c.contribution).toBeCloseTo(c.value * c.weight, 12);
    expect(d.components.reduce((sum, c) => sum + c.contribution, 0)).toBeCloseTo(d.total, 9);
  });

  it("component scores do not depend on the weights, so re-weighting is only the last step", () => {
    const base = deriveComponents(WORKED_EXAMPLE);
    const a = applyWeights(base, BALANCED);
    const b = applyWeights(base, SECURITY_CRITICAL);
    expect(a.componentScores).toEqual(b.componentScores);
    expect(a.total).not.toBe(b.total);
    expect(deriveEvaluation(WORKED_EXAMPLE, SECURITY_CRITICAL).componentScores).toEqual(a.componentScores);
  });

  it("a zero weight still shows the component, with contribution 0", () => {
    const d = deriveEvaluation(WORKED_EXAMPLE, { ms: 0.35, ais: 0.3, ss: 0.1, ts: 0.2, ds: 0.05, ps: 0 });
    const ps = d.components.find((c) => c.component === "performance")!;
    expect(ps.weight).toBe(0);
    expect(ps.contribution).toBe(0);
    expect(ps.value).toBeCloseTo(73.32, 9);
  });

  it("does not clamp the total, so a weight set that sums above 1 can exceed 100", () => {
    const d = deriveEvaluation(SNIPPET_AT(100).concat([{ name: "godClassCandidates", value: 0 }]), { ms: 0.5, ais: 0.5, ss: 0.5, ts: 0.5, ds: 0.5, ps: 0.5 });
    expect(d.total).toBeGreaterThan(100);
  });
});

describe("the derivation as a record", () => {
  it("refers to registered methods and carries the registry's method-set hash", () => {
    const d = deriveEvaluation(WORKED_EXAMPLE, BALANCED);
    expect(d.methodSetHash).toBe(METHOD_REGISTRY.methodSetHash);
    for (const s of d.signals) expect(getMethod(s.methodId), s.name).toBeDefined();
    for (const c of d.components) expect(getMethod(c.methodId), c.component).toBeDefined();
    expect(getMethod(d.scoreMethodId)).toBeDefined();
  });

  it("is plain data: it survives a JSON round trip unchanged", () => {
    const d = deriveEvaluation(WORKED_EXAMPLE, BALANCED);
    expect(JSON.parse(JSON.stringify(d))).toEqual(d);
  });

  it("is deterministic", () => {
    expect(deriveEvaluation(WORKED_EXAMPLE, BALANCED)).toEqual(deriveEvaluation(WORKED_EXAMPLE, BALANCED));
  });

  it("records each signal's raw value, unclamped value and normalised score", () => {
    const s = deriveComponents([{ name: "avgFunctionLength", value: 40 }]).signals[0]!;
    expect(s).toMatchObject({ name: "avgFunctionLength", component: "maintainability", methodId: "ecqs.normalize.avgFunctionLength", raw: 40, unclamped: 70, normalised: 70, flags: [] });
  });
});
