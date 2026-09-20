import { describe, expect, it, vi } from "vitest";

vi.mock("@infra/ai/code-review-chain", () => ({
  compareSnippets: vi.fn(),
  refactorSnippet: vi.fn(),
}));

import { analyzeStatic } from "./workspace.service";

const COMPONENT_KEYS = ["maintainability", "architecturalIntegrity", "security", "testing", "documentation", "performance"];

describe("analyzeStatic ecqs report", () => {
  it("gives a clean, well-documented snippet a high score", () => {
    const code = `
      /** Adds two numbers. */
      function add(a, b) {
        return a + b;
      }
    `;
    const result = analyzeStatic(code, "javascript");

    expect(result.ecqs.score).toBeGreaterThan(70);
    expect(result.ecqs.interpretation).toBeTruthy();
    for (const key of COMPONENT_KEYS) {
      expect(result.ecqs.breakdown[key]).toBeDefined();
      expect(result.ecqs.breakdown[key]!.interpretation).toBeTruthy();
    }
  });

  it("includes methodology metadata describing the score", () => {
    const result = analyzeStatic("function add(a, b) { return a + b; }", "javascript");
    expect(result.ecqs.methodology.description).toBeTruthy();
    expect(result.ecqs.methodology.benchmarks.length).toBe(4);
    for (const key of COMPONENT_KEYS) {
      expect(result.ecqs.methodology.weights[key]).toBeGreaterThan(0);
      expect(result.ecqs.methodology.componentDescriptions[key]).toBeTruthy();
    }
    expect(result.ecqs.methodology.metricDescriptions.avgCyclomaticComplexity).toBeTruthy();
  });

  it("scores security lower when secrets and OWASP patterns are present", () => {
    const clean = analyzeStatic("function add(a, b) { return a + b; }", "javascript");
    const risky = analyzeStatic(
      `
        const apiKey = "AKIAABCDEFGHIJKLMNOP";
        function run(userInput) {
          db.query(\`SELECT * FROM t WHERE x = \${userInput}\`);
          el.innerHTML = userInput;
        }
      `,
      "javascript"
    );

    expect(risky.ecqs.breakdown.security!.value).toBeLessThan(clean.ecqs.breakdown.security!.value);
    expect(risky.ecqs.breakdown.secretsFound!.interpretation).toBe("Needs Attention");
    expect(["Fair", "Needs Attention"]).toContain(risky.ecqs.breakdown.owaspFindingsCount!.interpretation);
  });

  it("includes an interpretation on every breakdown entry", () => {
    const result = analyzeStatic("function f() { return 1; }", "javascript");
    for (const entry of Object.values(result.ecqs.breakdown)) {
      expect(typeof entry.interpretation).toBe("string");
      expect(entry.interpretation.length).toBeGreaterThan(0);
    }
  });
});
