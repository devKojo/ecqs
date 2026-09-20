import { describe, expect, it } from "vitest";
import { computeAverageFunctionLength, estimateDuplication } from "./maintainability-signals";

describe("computeAverageFunctionLength", () => {
  it("measures a function's real line span", () => {
    const content = "function f(a) {\n  return a;\n}"; // 3 lines
    const result = computeAverageFunctionLength([{ path: "a.js", content }]);
    expect(result).toBe(3);
  });

  it("averages across multiple languages", () => {
    const files = [
      { path: "a.js", content: "function f(a) {\n  return a;\n}" }, // 3 lines
      { path: "a.py", content: "def f(a):\n    return a\n" }, // 2 lines
    ];
    const result = computeAverageFunctionLength(files);
    expect(result).toBe(2.5);
  });
});

describe("estimateDuplication", () => {
  it("reports 0% for a sample with no repeated token sequences", () => {
    const content = `
      function computeTax(amount) {
        if (amount > 1000) { return amount * 0.2; }
        return amount * 0.1;
      }
      function greetUser(name) {
        for (let i = 0; i < 3; i++) { console.log("Hello " + name); }
      }
    `;
    const result = estimateDuplication([{ path: "a.js", content }]);
    expect(result).toBe(0);
  });

  it("detects a cloned function body even with renamed identifiers", () => {
    const content = `
      function alpha(x) {
        if (x > 0) { console.log("positive value found here"); return x + 1; }
        return x - 1;
      }
      function beta(y) {
        if (y > 0) { console.log("positive value found here"); return y + 1; }
        return y - 1;
      }
    `;
    const result = estimateDuplication([{ path: "a.js", content }]);
    expect(result).toBeGreaterThan(0);
  });
});
