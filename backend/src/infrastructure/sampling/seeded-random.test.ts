import { describe, it, expect } from "vitest";
import { deriveSeed, mulberry32, seededShuffle } from "./seeded-random";

describe("deriveSeed", () => {
  it("is deterministic for the same inputs", () => {
    expect(deriveSeed("abc123", "1.0.0")).toBe(deriveSeed("abc123", "1.0.0"));
  });

  it("differs when the commit changes", () => {
    expect(deriveSeed("abc123", "1.0.0")).not.toBe(deriveSeed("def456", "1.0.0"));
  });

  it("differs when the sampling version changes", () => {
    expect(deriveSeed("abc123", "1.0.0")).not.toBe(deriveSeed("abc123", "2.0.0"));
  });
});

describe("mulberry32", () => {
  it("produces the same sequence for the same seed", () => {
    const rngA = mulberry32(42);
    const rngB = mulberry32(42);
    const seqA = [rngA(), rngA(), rngA()];
    const seqB = [rngB(), rngB(), rngB()];
    expect(seqA).toEqual(seqB);
  });

  it("produces values in [0, 1)", () => {
    const rng = mulberry32(1);
    for (let i = 0; i < 100; i++) {
      const v = rng();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe("seededShuffle", () => {
  it("is deterministic for the same seed", () => {
    const items = Array.from({ length: 20 }, (_, i) => i);
    const a = seededShuffle(items, mulberry32(7));
    const b = seededShuffle(items, mulberry32(7));
    expect(a).toEqual(b);
  });

  it("preserves the same set of elements", () => {
    const items = ["a", "b", "c", "d", "e"];
    const shuffled = seededShuffle(items, mulberry32(99));
    expect(shuffled.slice().sort()).toEqual(items.slice().sort());
  });

  it("does not mutate the input array", () => {
    const items = [1, 2, 3];
    seededShuffle(items, mulberry32(1));
    expect(items).toEqual([1, 2, 3]);
  });
});
