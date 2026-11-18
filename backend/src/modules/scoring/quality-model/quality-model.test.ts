import { describe, expect, it } from "vitest";
import { ISO_25010_2011, ISO_25010_TOTAL_SUBS, findSub } from "./iso25010-model";
import { DIMENSION_MAPPINGS, SIGNAL_MAPPINGS } from "./signal-map";
import { computeCoverage, type SignalObservation } from "./coverage";
import { SIGNAL_DEFINITIONS } from "../signal-definitions";

describe("ISO/IEC 25010:2011 model data", () => {
  it("has the standard's shape: 8 characteristics and 31 sub-characteristics", () => {
    expect(ISO_25010_2011).toHaveLength(8);
    expect(ISO_25010_TOTAL_SUBS).toBe(31);
  });

  it("has unique ids", () => {
    const ids = ISO_25010_2011.flatMap((c) => [c.id, ...c.subs.map((s) => s.id)]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("records that Maintainability has the five 2011 sub-characteristics", () => {
    const m = ISO_25010_2011.find((c) => c.id === "maintainability")!;
    expect(m.subs.map((s) => s.name)).toEqual(["Modularity", "Reusability", "Analysability", "Modifiability", "Testability"]);
  });

  it("records the 2023 renames without claiming Safety as a 2011 characteristic", () => {
    expect(ISO_25010_2011.find((c) => c.id === "usability")!.name2023).toBe("Interaction capability");
    expect(ISO_25010_2011.find((c) => c.id === "portability")!.name2023).toBe("Flexibility");
    expect(ISO_25010_2011.some((c) => /safety/i.test(c.name))).toBe(false);
  });

  it("marks sub-characteristics it could not confirm, so the UI can say so", () => {
    expect(findSub("maintainability.testability")!.sub.source).toBeNull();
    expect(findSub("security.confidentiality")!.sub.source).not.toBeNull();
  });
});

describe("signal and dimension mappings", () => {
  it("maps every ECQS signal definition", () => {
    const mapped = new Set(SIGNAL_MAPPINGS.map((m) => m.signal));
    for (const def of SIGNAL_DEFINITIONS) expect(mapped.has(def.name), def.name).toBe(true);
  });

  it("maps every signal to a sub-characteristic that exists", () => {
    for (const m of SIGNAL_MAPPINGS) {
      expect(findSub(m.subId), m.signal).toBeDefined();
      for (const also of m.alsoSupports ?? []) expect(findSub(also), `${m.signal} also ${also}`).toBeDefined();
    }
  });

  it("claims no signal is more than an indirect indicator", () => {
    expect(SIGNAL_MAPPINGS.every((m) => m.strength === "PROXY")).toBe(true);
  });

  it("never maps cyclomatic complexity to Performance efficiency, and says so for the Performance dimension", () => {
    expect(SIGNAL_MAPPINGS.find((m) => m.signal === "avgCyclomaticComplexity")!.subId.startsWith("performance-efficiency")).toBe(false);
    const perf = DIMENSION_MAPPINGS.find((d) => d.dimension === "performance")!;
    expect(perf.characteristicId).toBe("maintainability");
    expect(perf.note).toMatch(/not ISO Performance efficiency/);
  });

  it("labels Documentation as an ECQS addition, because the standard has no such attribute", () => {
    expect(DIMENSION_MAPPINGS.find((d) => d.dimension === "documentation")!.strength).toBe("ECQS_ADDITION");
  });

  it("covers all six ECQS dimensions", () => {
    expect(DIMENSION_MAPPINGS.map((d) => d.dimension).sort()).toEqual(["architecturalIntegrity", "documentation", "maintainability", "performance", "security", "testing"]);
  });

  it("lists which signals are not reproducible: the language-model ones and the run-time measurements", () => {
    expect(SIGNAL_MAPPINGS.filter((m) => !m.reproducible).map((m) => m.signal).sort()).toEqual(["aiAntiPatternCount", "aiQualityScore", "peakMemoryMb", "wallTimeMs"]);
  });
});

describe("computeCoverage", () => {
  const obs = (name: string, state: SignalObservation["state"], extra: Partial<SignalObservation> = {}): SignalObservation => ({ name, state, ...extra });
  const everySignal = (state: (name: string) => SignalObservation["state"]) =>
    SIGNAL_MAPPINGS.filter((m) => m.availableIn.includes("workspace")).map((m) => obs(m.signal, state(m.signal)));
  const status = (o: SignalObservation[], id: string) => computeCoverage(o).characteristics.find((x) => x.id === id)!.status;

  it("reports nothing assessed for an empty run, and still states the model's size", () => {
    const c = computeCoverage([]);
    expect(c.totals.subCharacteristics).toBe(31);
    expect(c.totals.assessed).toBe(0);
    expect(c.totals.implemented + c.totals.planned + c.totals.outOfScope).toBe(31);
  });

  it("matches the counts quoted in the technical documentation (16 with evidence, 2 planned, 13 out of scope)", () => {
    const t = computeCoverage([]).totals;
    expect([t.implemented, t.planned, t.outOfScope]).toEqual([16, 2, 13]);
  });

  it("only calls a sub-characteristic IMPLEMENTED when a signal is actually mapped to it", () => {
    const mapped = new Set([...SIGNAL_MAPPINGS.map((m) => m.subId), ...SIGNAL_MAPPINGS.flatMap((m) => m.alsoSupports ?? [])]);
    for (const c of ISO_25010_2011) for (const s of c.subs) if (s.assessability === "IMPLEMENTED") expect(mapped.has(s.id), s.id).toBe(true);
  });

  it("marks a sub-characteristic assessed only when a mapped signal was extracted", () => {
    const c = computeCoverage([obs("docCoveragePercent", "ASSESSED", { scoredAs: 50 }), obs("secretsFound", "FAILED_TO_EXTRACT", { reason: "no rules for php" })]);
    const sub = (id: string) => c.characteristics.flatMap((x) => x.subs).find((s) => s.id === id)!;
    expect(sub("maintainability.analysability").assessed).toBe(true);
    expect(sub("security.confidentiality").assessed).toBe(false);
    expect(sub("security.confidentiality").signals[0]).toMatchObject({ state: "FAILED_TO_EXTRACT", reason: "no rules for php" });
  });

  it("flags a signal that could not be extracted but still fed the score with a stand-in", () => {
    const c = computeCoverage([obs("eslintErrorDensity", "FAILED_TO_EXTRACT", { reason: "no rules for python", scoredAs: 100 })]);
    const s = c.characteristics.flatMap((x) => x.subs).find((x) => x.id === "reliability.maturity")!.signals.find((x) => x.name === "eslintErrorDensity")!;
    expect(s).toMatchObject({ state: "FAILED_TO_EXTRACT", scored: true, scoredAs: 100, standIn: true });
  });

  it("shows measured-but-unscored signals as measured and not scored", () => {
    const c = computeCoverage([obs("errorHandlingCoveragePercent", "ASSESSED")]);
    const s = c.characteristics.flatMap((x) => x.subs).find((x) => x.id === "reliability.fault-tolerance")!.signals[0]!;
    expect(s).toMatchObject({ state: "ASSESSED", scored: false });
  });

  it("gives out-of-scope characteristics a status that says the method cannot see them", () => {
    const c = computeCoverage([]);
    expect(c.characteristics.find((x) => x.id === "compatibility")!.status).toBe("NOT_ASSESSABLE_BY_METHOD");
    expect(c.characteristics.find((x) => x.id === "performance-efficiency")!.status).toBe("NOT_MEASURED_THIS_RUN");
    expect(c.characteristics.find((x) => x.id === "maintainability")!.status).toBe("NOT_MEASURED_THIS_RUN");
  });

  it("leaves Repo-Analysis-only signals out of the view", () => {
    const names = computeCoverage([]).characteristics.flatMap((c) => c.subs).flatMap((s) => s.signals).map((s) => s.name);
    expect(names).not.toContain("testToCodeRatio");
    expect(names).not.toContain("aiQualityScore");
    expect(names).toContain("avgCyclomaticComplexity");
  });

  it("calls a characteristic Assessed when every sub-characteristic ECQS looked at was measured, and partial otherwise", () => {
    const all = everySignal(() => "ASSESSED");
    expect(status(all, "reliability")).toBe("ASSESSED");
    expect(status(all.map((o) => (o.name === "eslintErrorDensity" ? { ...o, state: "FAILED_TO_EXTRACT" as const } : o)), "reliability")).toBe("ASSESSED_PARTIALLY");
  });

  it("ignores signals with nothing to evaluate, and reports a characteristic made only of them as not applicable", () => {
    const all = everySignal((n) => (n === "accessibilityViolationCount" ? "NOT_APPLICABLE" : "ASSESSED"));
    expect(status(all, "usability")).toBe("NOT_APPLICABLE_TO_INPUT");
    expect(status(everySignal((n) => (n === "installabilityPinnedPercent" ? "NOT_APPLICABLE" : "ASSESSED")), "portability")).toBe("ASSESSED");
  });

  it("is deterministic and JSON-serialisable", () => {
    const input = [obs("avgCyclomaticComplexity", "ASSESSED", { scoredAs: 80 })];
    expect(computeCoverage(input)).toEqual(computeCoverage(input));
    expect(JSON.parse(JSON.stringify(computeCoverage(input)))).toEqual(computeCoverage(input));
  });
});
