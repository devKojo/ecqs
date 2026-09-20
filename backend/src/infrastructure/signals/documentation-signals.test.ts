import { describe, expect, it } from "vitest";
import { computeDocumentationCoverage } from "./documentation-signals";

describe("computeDocumentationCoverage", () => {
  it("counts a JSDoc-preceded function as documented", () => {
    const content = "/** does a thing */\nfunction foo() { return 1; }\nfunction bar() { return 2; }";
    const result = computeDocumentationCoverage([{ path: "a.js", content }]);
    expect(result.totalDeclarations).toBe(2);
    expect(result.documentedDeclarations).toBe(1);
    expect(result.coveragePercent).toBe(50);
  });

  it("counts an exported documented function (comment precedes the export wrapper)", () => {
    const content = "/** does a thing */\nexport function foo() { return 1; }";
    const result = computeDocumentationCoverage([{ path: "a.ts", content }]);
    expect(result.documentedDeclarations).toBe(1);
  });

  it("does not count a line comment as a doc comment", () => {
    const content = "// just a note\nfunction foo() { return 1; }";
    const result = computeDocumentationCoverage([{ path: "a.js", content }]);
    expect(result.documentedDeclarations).toBe(0);
  });

  it("treats a leading docstring as documentation in Python", () => {
    const content = 'def foo():\n    """does a thing"""\n    return 1\n\ndef bar():\n    return 2\n';
    const result = computeDocumentationCoverage([{ path: "a.py", content }]);
    expect(result.totalDeclarations).toBe(2);
    expect(result.documentedDeclarations).toBe(1);
  });

  it("reports 100% coverage when there are no declarations", () => {
    const result = computeDocumentationCoverage([{ path: "a.js", content: "const x = 1;" }]);
    expect(result.coveragePercent).toBe(100);
  });
});
