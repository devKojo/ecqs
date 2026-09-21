import { describe, expect, it } from "vitest";
import { computeArchitectureSignal, computeArchitectureSignalWithPerFile } from "./architecture-signals";

describe("computeArchitectureSignal", () => {
  it("computes afferent/efferent coupling from relative imports", () => {
    const files = [
      { path: "a.ts", content: 'import { b } from "./b";\nb();' },
      { path: "b.ts", content: "export function b() {}" },
    ];
    const result = computeArchitectureSignal(files);
    expect(result.avgEfferentCoupling).toBeGreaterThan(0); // a.ts depends on b.ts
    expect(result.avgAfferentCoupling).toBeGreaterThan(0); // b.ts is depended on
  });

  it("detects a circular dependency cluster via Tarjan SCC", () => {
    const files = [
      { path: "a.ts", content: 'import { b } from "./b";' },
      { path: "b.ts", content: 'import { a } from "./a";' },
    ];
    const result = computeArchitectureSignal(files);
    expect(result.circularDependencyCount).toBe(1);
  });

  it("reports no circular dependency for a simple acyclic chain", () => {
    const files = [
      { path: "a.ts", content: 'import { b } from "./b";' },
      { path: "b.ts", content: "export const b = 1;" },
    ];
    const result = computeArchitectureSignal(files);
    expect(result.circularDependencyCount).toBe(0);
  });

  it("flags a god-class candidate by LOC and method count", () => {
    const methods = Array.from({ length: 21 }, (_, i) => `  method${i}() { return ${i}; }`).join("\n");
    const padding = Array.from({ length: 490 }, () => "  // padding").join("\n");
    const content = `class Big {\n${methods}\n${padding}\n}`;
    const result = computeArchitectureSignal([{ path: "big.ts", content }]);
    expect(result.godClassCandidates).toBe(1);
  });

  it("does not flag Java coupling from absolute package imports", () => {
    const files = [
      { path: "A.java", content: 'import com.foo.B;\nclass A { void m() { B.x(); } }' },
      { path: "B.java", content: "package com.foo;\nclass B { static void x() {} }" },
    ];
    const result = computeArchitectureSignal(files);
    expect(result.avgEfferentCoupling).toBe(0);
  });
});

describe("computeArchitectureSignalWithPerFile", () => {
  it("attributes total (efferent + afferent) coupling per file, keyed by path", () => {
    const files = [
      { path: "a.ts", content: 'import { b } from "./b";\nb();' },
      { path: "b.ts", content: "export function b() {}" },
    ];
    const result = computeArchitectureSignalWithPerFile(files);
    expect(result.perFileCoupling.get("a.ts")).toBe(1); // 1 efferent, 0 afferent
    expect(result.perFileCoupling.get("b.ts")).toBe(1); // 0 efferent, 1 afferent
    expect(result.circularDependencyCount).toBe(0);
  });
});
