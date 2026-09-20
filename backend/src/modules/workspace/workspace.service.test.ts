import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@infra/ai/code-review-chain", () => ({
  compareSnippets: vi.fn(),
  refactorSnippet: vi.fn(),
}));

vi.mock("@infra/security/osv-client", () => ({
  checkDependencies: vi.fn().mockResolvedValue([]),
}));

import { checkDependencies } from "@infra/security/osv-client";
import { analyzeStatic } from "./workspace.service";

const COMPONENT_KEYS = ["maintainability", "architecturalIntegrity", "security", "testing", "documentation", "performance"];

describe("analyzeStatic ecqs report", () => {
  beforeEach(() => {
    vi.mocked(checkDependencies).mockClear();
    vi.mocked(checkDependencies).mockResolvedValue([]);
  });

  it("gives a clean, well-documented snippet a high score", async () => {
    const code = `
      /** Adds two numbers. */
      function add(a, b) {
        return a + b;
      }
    `;
    const result = await analyzeStatic(code, "javascript");

    expect(result.ecqs.score).toBeGreaterThan(70);
    expect(result.ecqs.interpretation).toBeTruthy();
    for (const key of COMPONENT_KEYS) {
      expect(result.ecqs.breakdown[key]).toBeDefined();
      expect(result.ecqs.breakdown[key]!.interpretation).toBeTruthy();
    }
  });

  it("includes methodology metadata describing the score", async () => {
    const result = await analyzeStatic("function add(a, b) { return a + b; }", "javascript");
    expect(result.ecqs.methodology.description).toBeTruthy();
    expect(result.ecqs.methodology.benchmarks.length).toBe(4);
    for (const key of COMPONENT_KEYS) {
      expect(result.ecqs.methodology.weights[key]).toBeGreaterThan(0);
      expect(result.ecqs.methodology.componentDescriptions[key]).toBeTruthy();
    }
    expect(result.ecqs.methodology.metricDescriptions.avgCyclomaticComplexity).toBeTruthy();
  });

  it("scores security lower when secrets and OWASP patterns are present", async () => {
    const clean = await analyzeStatic("function add(a, b) { return a + b; }", "javascript");
    const risky = await analyzeStatic(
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

  it("includes an interpretation on every breakdown entry", async () => {
    const result = await analyzeStatic("function f() { return 1; }", "javascript");
    for (const entry of Object.values(result.ecqs.breakdown)) {
      expect(typeof entry.interpretation).toBe("string");
      expect(entry.interpretation.length).toBeGreaterThan(0);
    }
  });

  it("does not run a dependency CVE check for a non-package.json snippet", async () => {
    const result = await analyzeStatic("function f() { return 1; }", "javascript", "snippet.js");
    expect(result.security.dependencyVulnerabilities).toEqual([]);
    expect(checkDependencies).not.toHaveBeenCalled();
  });

  it("runs a dependency CVE check when the filename is package.json", async () => {
    vi.mocked(checkDependencies).mockResolvedValueOnce([
      { package: "lodash", version: "4.17.15", vulnerabilities: [{ id: "GHSA-xxx", summary: "Prototype pollution", severity: "HIGH" }] },
    ]);
    const pkgJson = JSON.stringify({ dependencies: { lodash: "4.17.15" } });

    const result = await analyzeStatic(pkgJson, "json", "package.json");

    expect(checkDependencies).toHaveBeenCalledWith(pkgJson);
    expect(result.security.dependencyVulnerabilities[0]!.package).toBe("lodash");
    expect(result.ecqs.breakdown.dependencyVulnHighCount!.value).toBe(1);
    expect(result.ecqs.breakdown.security!.value).toBeLessThan(100);
  });

  it("detects a package.json nested under a directory path too", async () => {
    vi.mocked(checkDependencies).mockResolvedValueOnce([]);
    await analyzeStatic("{}", "json", "project/package.json");
    expect(checkDependencies).toHaveBeenCalledWith("{}");
  });

  it("runs a dependency CVE check when the content looks like a manifest, even under the default filename", async () => {
    vi.mocked(checkDependencies).mockResolvedValueOnce([]);
    const pkgJson = JSON.stringify({ dependencies: { lodash: "4.17.15" } });

    await analyzeStatic(pkgJson, "json", "source_a.txt");

    expect(checkDependencies).toHaveBeenCalledWith(pkgJson);
  });

  it("does not treat arbitrary JSON without a dependencies/devDependencies field as a manifest", async () => {
    await analyzeStatic(JSON.stringify({ foo: "bar" }), "json", "source_a.txt");
    expect(checkDependencies).not.toHaveBeenCalled();
  });
});
