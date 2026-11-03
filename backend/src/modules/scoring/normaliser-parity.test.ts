import { describe, expect, it } from "vitest";
import { SIGNAL_DEFINITIONS } from "./signal-definitions";
import { SIGNAL_CATEGORY_MAP, categoryOf, normaliseMetric } from "./signal-category-map";
import { LEGACY_SIGNALS } from "./legacy-scoring.testkit";

// The normalisers as they were hard-coded in signal-category-map.ts before they became data, copied verbatim into the
// shared test kit. This is the oracle the data table must match to the last bit, so moving the formulas could not change
// any historical score.
const LEGACY = LEGACY_SIGNALS;

// Whole numbers, fractions, boundaries either side of every grace threshold, negatives and very large values.
function grid(): number[] {
  const values = new Set<number>([0, 0.01, 0.1, 0.25, 0.3, 0.5, 1, 1.5, 2, 3, 4.99, 5, 5.01, 7, 8, 8.01, 10, 10.01, 14, 15, 18, 20, 24.99, 25, 25.01, 40, 50, 74, 75, 99, 100, 101, 150, 1e3, 1e6, -1, -0.5, -100, 0.123456789, 33.333333333333336]);
  for (let i = 0; i <= 400; i++) values.add(i / 4);
  return [...values];
}

describe("signal definitions reproduce the legacy normalisers exactly", () => {
  it("defines exactly the signals the legacy map defined, no more and no fewer", () => {
    expect(SIGNAL_DEFINITIONS.map((d) => d.name).sort()).toEqual(Object.keys(LEGACY).sort());
    expect(Object.keys(SIGNAL_CATEGORY_MAP).sort()).toEqual(Object.keys(LEGACY).sort());
  });

  it("keeps every signal on the same component", () => {
    for (const [name, legacy] of Object.entries(LEGACY)) expect(categoryOf(name)).toBe(legacy.component);
  });

  describe.each(Object.keys(LEGACY))("%s", (name) => {
    it("gives a bit-identical score for every probe value", () => {
      for (const v of grid()) {
        const expected = LEGACY[name]!.toScore(v);
        const actual = normaliseMetric(name, v)!;
        // Object.is distinguishes -0 from 0 and treats NaN as equal to itself, so this is a bitwise comparison.
        expect(Object.is(actual, expected), `${name}(${v}): expected ${expected}, got ${actual}`).toBe(true);
      }
    });

    it("keeps every score within 0-100", () => {
      for (const v of grid()) {
        const score = normaliseMetric(name, v)!;
        expect(score).toBeGreaterThanOrEqual(0);
        expect(score).toBeLessThanOrEqual(100);
      }
    });
  });

  it("returns null and no category for a metric that is not a scored signal", () => {
    expect(normaliseMetric("loggingCoveragePercent", 50)).toBeNull();
    expect(categoryOf("godClassCandidates")).toBeNull();
    expect(categoryOf("toString")).toBeNull();
  });
});
