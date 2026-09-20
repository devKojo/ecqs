import { describe, expect, it } from "vitest";
import { computeReliabilitySignal } from "./reliability-signals";

describe("computeReliabilitySignal", () => {
  it("gives full credit when there is no async work in the sample", () => {
    const result = computeReliabilitySignal([{ path: "a.js", content: "function f() { return 1; }" }]);
    expect(result.errorHandlingCoveragePercent).toBe(100);
  });

  it("penalises an async call site with no try/catch", () => {
    const content = "async function f() { await g(); }";
    const result = computeReliabilitySignal([{ path: "a.js", content }]);
    expect(result.errorHandlingCoveragePercent).toBe(0);
  });

  it("credits an async call site wrapped in try/catch", () => {
    const content = "async function f() { try { await g(); } catch (e) { console.error(e); } }";
    const result = computeReliabilitySignal([{ path: "a.js", content }]);
    expect(result.errorHandlingCoveragePercent).toBe(100);
    expect(result.loggingCoveragePercent).toBe(100);
  });

  it("detects Python logging calls", () => {
    const content = "def f():\n    logging.error('bad')\n";
    const result = computeReliabilitySignal([{ path: "a.py", content }]);
    expect(result.loggingCoveragePercent).toBe(100);
  });

  it("detects Go log calls", () => {
    const content = "package main\nfunc f() {\n  log.Println(\"hi\")\n}";
    const result = computeReliabilitySignal([{ path: "a.go", content }]);
    expect(result.loggingCoveragePercent).toBe(100);
  });

  it("reports 0% logging coverage when no logging call exists", () => {
    const result = computeReliabilitySignal([{ path: "a.js", content: "function f() { return 1; }" }]);
    expect(result.loggingCoveragePercent).toBe(0);
  });
});
