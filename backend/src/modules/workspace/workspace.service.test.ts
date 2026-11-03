import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@infra/ai/code-review-chain", () => ({
  compareSnippets: vi.fn(),
  refactorSnippet: vi.fn(),
}));

vi.mock("@infra/security/osv-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@infra/security/osv-client")>();
  return { ...actual, checkDependenciesWithStatus: vi.fn().mockResolvedValue({ status: "ok", results: [] }) };
});

import { checkDependenciesWithStatus } from "@infra/security/osv-client";
import { compareSnippets } from "@infra/ai/code-review-chain";
import { analyzeStatic, compareSources, getSupportedLanguages, UnsupportedLanguageError } from "./workspace.service";

const COMPONENT_KEYS = ["maintainability", "architecturalIntegrity", "security", "testing", "documentation", "performance"];

describe("analyzeStatic ecqs report", () => {
  beforeEach(() => {
    vi.mocked(checkDependenciesWithStatus).mockClear();
    vi.mocked(checkDependenciesWithStatus).mockResolvedValue({ status: "ok", results: [] });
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

  it("scores with the supplied weight profile and reports those weights", async () => {
    const securityHeavy = { ms: 0, ais: 0, ss: 1, ts: 0, ds: 0, ps: 0 };
    const code = "function add(a, b) { return a + b; }";

    const balanced = await analyzeStatic(code, "javascript");
    const custom = await analyzeStatic(code, "javascript", undefined, securityHeavy);

    expect(custom.ecqs.methodology.weights.security).toBe(1);
    expect(custom.ecqs.methodology.weights.maintainability).toBe(0);
    expect(custom.ecqs.score).toBeCloseTo(custom.ecqs.breakdown.security!.value, 5);
    expect(balanced.ecqs.methodology.weights.security).toBe(0.2);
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

  it("reports deprecated/insecure API usage and lowers security for it", async () => {
    const clean = await analyzeStatic("function add(a, b) { return a + b; }", "javascript");
    const risky = await analyzeStatic(["const c = crypto.createCipher('aes192', pw);", "fs.exists(p, cb);"].join("\n"), "javascript");

    expect(clean.security.apiHazards).toEqual([]);
    expect(clean.ecqs.breakdown.apiHazardPenalty!.value).toBe(0);

    expect(risky.security.apiHazards.map((h) => h.ruleId).sort()).toEqual(["js-crypto-createcipher", "js-fs-exists"]);
    // createCipher is high (15) and fs.exists is low (3).
    expect(risky.ecqs.breakdown.apiHazardPenalty!.value).toBe(18);
    expect(risky.ecqs.breakdown.security!.value).toBeLessThan(clean.ecqs.breakdown.security!.value);
    expect(risky.ecqs.methodology.metricDescriptions.apiHazardPenalty).toBeTruthy();
  });

  it("finds API hazards in non-JavaScript snippets too", async () => {
    const result = await analyzeStatic(["import imp", "now = datetime.utcnow()", ""].join("\n"), "python");
    expect(result.security.apiHazards.map((h) => h.ruleId).sort()).toEqual(["py-datetime-utcnow", "py-module-imp"]);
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
    expect(checkDependenciesWithStatus).not.toHaveBeenCalled();
  });

  it("runs a dependency CVE check when the filename is package.json", async () => {
    vi.mocked(checkDependenciesWithStatus).mockResolvedValueOnce({
      status: "ok",
      results: [{ package: "lodash", version: "4.17.15", ecosystem: "npm", vulnerabilities: [{ id: "GHSA-xxx", summary: "Prototype pollution", severity: "HIGH" }] }],
    });
    const pkgJson = JSON.stringify({ dependencies: { lodash: "4.17.15" } });

    const result = await analyzeStatic(pkgJson, "json", "package.json");

    expect(checkDependenciesWithStatus).toHaveBeenCalledWith({ ecosystem: "npm", entries: [{ name: "lodash", version: "4.17.15" }] });
    expect(result.security.dependencyVulnerabilities[0]!.package).toBe("lodash");
    expect(result.ecqs.breakdown.dependencyVulnHighCount!.value).toBe(1);
    expect(result.ecqs.breakdown.security!.value).toBeLessThan(100);
  });

  it("detects a package.json nested under a directory path too", async () => {
    const pkgJson = JSON.stringify({ dependencies: {} });
    await analyzeStatic(pkgJson, "json", "project/package.json");
    expect(checkDependenciesWithStatus).toHaveBeenCalledWith({ ecosystem: "npm", entries: [] });
  });

  it("runs a dependency CVE check when the content looks like a manifest, even under the default filename", async () => {
    const pkgJson = JSON.stringify({ dependencies: { lodash: "4.17.15" } });

    await analyzeStatic(pkgJson, "json", "source_a.txt");

    expect(checkDependenciesWithStatus).toHaveBeenCalledWith({ ecosystem: "npm", entries: [{ name: "lodash", version: "4.17.15" }] });
  });

  it("does not treat arbitrary JSON without a dependencies/devDependencies field as a manifest", async () => {
    // Arbitrary JSON isn't an analysable language either, so it is refused before any dependency check runs.
    await expect(analyzeStatic(JSON.stringify({ foo: "bar" }), "json", "source_a.txt")).rejects.toBeInstanceOf(UnsupportedLanguageError);
    expect(checkDependenciesWithStatus).not.toHaveBeenCalled();
  });

  it("detects a requirements.txt (PyPI) manifest by content under any filename", async () => {
    const requirements = "flask==2.0.1\ndjango==3.2.0\n# a comment\n";
    await analyzeStatic(requirements, "python", "source_a.txt");
    expect(checkDependenciesWithStatus).toHaveBeenCalledWith({
      ecosystem: "PyPI",
      entries: [
        { name: "flask", version: "2.0.1" },
        { name: "django", version: "3.2.0" },
      ],
    });
  });

  it("detects a go.mod (Go) manifest by content under any filename", async () => {
    const goMod = "module example.com/app\n\ngo 1.21\n\nrequire golang.org/x/text v0.3.0\n";
    await analyzeStatic(goMod, "go", "source_a.txt");
    expect(checkDependenciesWithStatus).toHaveBeenCalledWith({ ecosystem: "Go", entries: [{ name: "golang.org/x/text", version: "v0.3.0" }] });
  });

  it("detects a pom.xml (Maven) manifest by content under any filename", async () => {
    const pom = `<project><dependencies><dependency><groupId>org.apache.commons</groupId><artifactId>commons-lang3</artifactId><version>3.9</version></dependency></dependencies></project>`;
    await analyzeStatic(pom, "java", "source_a.txt");
    expect(checkDependenciesWithStatus).toHaveBeenCalledWith({ ecosystem: "Maven", entries: [{ name: "org.apache.commons:commons-lang3", version: "3.9" }] });
  });
});

describe("getSupportedLanguages", () => {
  it("lists every static-analysis language and its dependency manifest", () => {
    const info = getSupportedLanguages();
    const languageKeys = info.staticAnalysisLanguages.map((l) => l.key);
    expect(languageKeys).toEqual(["javascript", "typescript", "python", "java", "go", "c", "cpp", "csharp", "php"]);

    const ecosystems = info.dependencyManifests.map((m) => m.ecosystem);
    expect(ecosystems.sort()).toEqual(["Go", "Maven", "NuGet", "PyPI", "npm"].sort());
    expect(info.dependencyManifests.find((m) => m.ecosystem === "npm")?.filename).toBe("package.json");
    expect(info.dependencyManifests.find((m) => m.ecosystem === "PyPI")?.filename).toBe("requirements.txt");
    expect(info.dependencyManifests.find((m) => m.ecosystem === "Maven")?.filename).toBe("pom.xml");
    expect(info.dependencyManifests.find((m) => m.ecosystem === "Go")?.filename).toBe("go.mod");
    expect(info.dependencyManifests.find((m) => m.ecosystem === "NuGet")?.filename).toBe("*.csproj");

    expect(info.dynamicExecutionLanguages).toContain("javascript");
    expect(info.dynamicExecutionLanguages).toContain("python");
    expect(info.dynamicExecutionLanguages).toContain("php");
  });
});

describe("analyzeStatic language handling", () => {
  it("reports a syntax error in a non-JavaScript language", async () => {
    const result = await analyzeStatic("def broken(:\n    return 1\n", "python");
    const syntax = result.findings.filter((f) => f.ruleId === "syntax-error");
    expect(syntax.length).toBeGreaterThan(0);
    expect(syntax[0]!.severity).toBe("error");
    expect(syntax[0]!.line).toBe(1);
  });

  it("reports a syntax error in JavaScript", async () => {
    const result = await analyzeStatic("function ( {", "javascript");
    expect(result.findings.some((f) => f.severity === "error")).toBe(true);
  });

  it("reports no syntax error for valid code", async () => {
    const result = await analyzeStatic("def ok():\n    return 1\n", "python");
    expect(result.findings.filter((f) => f.ruleId === "syntax-error")).toHaveLength(0);
  });

  it("analyses PHP and flags a PHP syntax error", async () => {
    const ok = await analyzeStatic("<?php\nfunction add($a, $b) { return $a + $b; }\n", "php");
    expect(ok.supported).toBe(true);
    expect(ok.findings.filter((f) => f.ruleId === "syntax-error")).toHaveLength(0);

    const broken = await analyzeStatic("<?php\nfunction add($a, $b { return $a + $b; }\n", "php");
    expect(broken.findings.some((f) => f.ruleId === "syntax-error")).toBe(true);
  });

  it.each(["ruby", "rust", "plaintext"])("refuses to analyse unsupported language %s", async (language) => {
    await expect(analyzeStatic("puts 'hi'", language)).rejects.toBeInstanceOf(UnsupportedLanguageError);
  });
});

describe("compareSources winner", () => {
  const CLEAN = "/** Adds. */\nfunction add(a, b) {\n  return a + b;\n}\n";
  const MESSY = "var x = 1\nvar x = 2\nif (x == 2) { eval('x') }\nfunction f(){ debugger }\n";

  it("names the higher-scoring side the winner even when the AI preferred the other", async () => {
    vi.mocked(compareSnippets).mockResolvedValue({ winner: "B", summary: "s", differences: [] });
    const result = await compareSources({
      sourceA: { code: CLEAN, language: "javascript", filename: "a.js" },
      sourceB: { code: MESSY, language: "javascript", filename: "b.js" },
    });
    expect(result.refactorQuality.A.score).toBeGreaterThan(result.refactorQuality.B.score);
    expect(result.winner).toBe("A");
    expect(result.scoreDelta).toBeGreaterThan(0);
  });

  it("reports a tie with a zero delta when both sides score the same", async () => {
    vi.mocked(compareSnippets).mockResolvedValue({ winner: "A", summary: "s", differences: [] });
    const result = await compareSources({
      sourceA: { code: CLEAN, language: "javascript", filename: "a.js" },
      sourceB: { code: CLEAN, language: "javascript", filename: "b.js" },
    });
    expect(result.winner).toBe("tie");
    expect(result.scoreDelta).toBe(0);
  });

  it("refuses an unsupported language before calling the AI", async () => {
    vi.mocked(compareSnippets).mockClear();
    await expect(
      compareSources({
        sourceA: { code: "puts 1", language: "ruby", filename: "a.rb" },
        sourceB: { code: CLEAN, language: "javascript", filename: "b.js" },
      })
    ).rejects.toBeInstanceOf(UnsupportedLanguageError);
    expect(compareSnippets).not.toHaveBeenCalled();
  });
});
