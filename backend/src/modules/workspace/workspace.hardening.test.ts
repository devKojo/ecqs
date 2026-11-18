import { describe, it, expect } from "vitest";
import { analyzeStaticDetailed, hasSyntaxError, interpretWithSyntaxCap, MAX_RETURNED_FINDINGS } from "./workspace.service";
import { SourceTooComplexError } from "@infra/parsing/parser";
import { compareSnippetsSchema, dynamicAnalysisSchema, refactorSnippetSchema, staticAnalysisSchema } from "./workspace.types";

describe("workspace input schemas", () => {
  const ok = { code: "x = 1", language: "javascript" };

  it("rejects NUL characters in code (they can't be stored, so the run used to vanish silently)", () => {
    for (const schema of [staticAnalysisSchema, dynamicAnalysisSchema]) expect(schema.safeParse({ ...ok, code: "a\u0000b" }).success).toBe(false);
    expect(compareSnippetsSchema.safeParse({ sourceA: { ...ok, filename: "a.js", code: "a\u0000" }, sourceB: { ...ok, filename: "b.js" } }).success).toBe(false);
  });

  it("rejects NUL and over-long filenames", () => {
    expect(staticAnalysisSchema.safeParse({ ...ok, filename: "a\u0000.js" }).success).toBe(false);
    expect(staticAnalysisSchema.safeParse({ ...ok, filename: "a".repeat(256) }).success).toBe(false);
    expect(refactorSnippetSchema.safeParse({ ...ok, filename: "a".repeat(255) }).success).toBe(true);
  });

  it("trims the language so ' javascript ' is the same as 'javascript'", () => {
    expect(staticAnalysisSchema.parse({ ...ok, language: " javascript " }).language).toBe("javascript");
    expect(dynamicAnalysisSchema.parse({ ...ok, language: "python\n" }).language).toBe("python");
    expect(staticAnalysisSchema.safeParse({ ...ok, language: "   " }).success).toBe(false);
  });
});

describe("score honesty for code that does not parse", () => {
  const syntaxFindings = [{ line: 1, column: 1, ruleId: null, severity: "error" as const, message: "Parsing error: Unexpected token (" }];

  it("detects ESLint parsing errors and our own syntax-error rule", () => {
    expect(hasSyntaxError(syntaxFindings)).toBe(true);
    expect(hasSyntaxError([{ line: 1, column: 1, ruleId: "syntax-error", severity: "error", message: "Syntax error: missing )" }])).toBe(true);
    expect(hasSyntaxError([{ line: 1, column: 1, ruleId: "no-unused-vars", severity: "warning", message: "x" }])).toBe(false);
  });

  it("caps Excellent and Good at Fair, and leaves lower labels alone", () => {
    expect(interpretWithSyntaxCap(95, syntaxFindings)).toBe("Fair");
    expect(interpretWithSyntaxCap(75, syntaxFindings)).toBe("Fair");
    expect(interpretWithSyntaxCap(40, syntaxFindings)).toBe("Needs Attention");
    expect(interpretWithSyntaxCap(95, [])).toBe("Excellent");
  });

  it("a broken file is not labelled Excellent end to end, and says why", async () => {
    const { result } = await analyzeStaticDetailed("function (", "javascript", "broken.js");
    expect(result.ecqs.interpretation).not.toBe("Excellent");
    expect(result.ecqs.interpretation).not.toBe("Good");
    expect(result.ecqs.caveat).toMatch(/syntax errors/i);
  });
});

describe("static analysis limits", () => {
  it("caps the returned findings but not the scoring input", async () => {
    const { result } = await analyzeStaticDetailed("var a = 1;\n".repeat(2000), "javascript", "noisy.js");
    expect(result.findings.length).toBe(MAX_RETURNED_FINDINGS);
    expect(result.findingsTruncated!.total).toBeGreaterThan(MAX_RETURNED_FINDINGS);
    expect(result.findingsTruncated!.shown).toBe(MAX_RETURNED_FINDINGS);
  });

  it("does not mark a small result as truncated", async () => {
    const { result } = await analyzeStaticDetailed("export const a = 1;\n", "javascript", "ok.js");
    expect(result.findingsTruncated).toBeUndefined();
  });

  it("refuses a source whose parse exceeds the budget instead of stalling the API", async () => {
    const started = Date.now();
    await expect(analyzeStaticDetailed('password="' + '"'.repeat(60_000), "javascript", "evil.js")).rejects.toBeInstanceOf(SourceTooComplexError);
    expect(Date.now() - started).toBeLessThan(10_000);
  }, 30_000);
});
