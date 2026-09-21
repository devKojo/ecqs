import { describe, expect, it } from "vitest";
import { computeCyclomaticComplexity, computeCyclomaticComplexityPerFile } from "./complexity-signals";

describe("computeCyclomaticComplexity", () => {
  it("scores a straight-line JS function as complexity 1", () => {
    const result = computeCyclomaticComplexity([{ path: "a.js", content: "function f(a) { return a + 1; }" }]);
    expect(result.avgCyclomaticComplexity).toBe(1);
  });

  it("counts branches and logical operators in a JS function", () => {
    const content = `
      function f(a, b) {
        if (a && b) {
          return 1;
        } else if (b) {
          return 2;
        }
        return 3;
      }
    `;
    // 1 (base) + if + else-if + && = 4
    const result = computeCyclomaticComplexity([{ path: "a.js", content }]);
    expect(result.avgCyclomaticComplexity).toBe(4);
  });

  it("attributes a nested function's branches to itself, not the enclosing function", () => {
    const content = `
      function outer(a) {
        function inner(b) {
          if (b) { return 1; }
          return 2;
        }
        return inner(a);
      }
    `;
    const result = computeCyclomaticComplexity([{ path: "a.js", content }]);
    // outer = 1 (no branches of its own), inner = 2 (one if) => avg 1.5
    expect(result.avgCyclomaticComplexity).toBe(1.5);
    expect(result.maxCyclomaticComplexity).toBe(2);
  });

  it("counts branches and boolean operators in a Python function", () => {
    const content = `
def f(a, b):
    if a and b:
        return 1
    elif b:
        return 2
    return 3
`;
    // 1 + if + elif + and = 4
    const result = computeCyclomaticComplexity([{ path: "a.py", content }]);
    expect(result.avgCyclomaticComplexity).toBe(4);
  });

  it("counts branches in a Java method", () => {
    const content = `
      class Foo {
        int bar(int a) {
          if (a > 0 && a < 10) {
            return 1;
          } else if (a < 0) {
            return -1;
          }
          return 0;
        }
      }
    `;
    const result = computeCyclomaticComplexity([{ path: "Foo.java", content }]);
    expect(result.avgCyclomaticComplexity).toBe(4);
  });

  it("counts branches in a Go function", () => {
    const content = `
      package main
      func f(a int) int {
        if a > 0 && a < 10 {
          return 1
        } else if a < 0 {
          return -1
        }
        return 0
      }
    `;
    const result = computeCyclomaticComplexity([{ path: "main.go", content }]);
    expect(result.avgCyclomaticComplexity).toBe(4);
  });

  it("counts branches in a C function", () => {
    const content = `
      int f(int a) {
        if (a > 0 && a < 10) {
          return 1;
        } else if (a < 0) {
          return -1;
        }
        return 0;
      }
    `;
    const result = computeCyclomaticComplexity([{ path: "foo.c", content }]);
    expect(result.avgCyclomaticComplexity).toBe(4);
  });

  it("counts branches in a C++ method", () => {
    const content = `
      class Foo {
        int bar(int a) {
          if (a > 0 && a < 10) {
            return 1;
          } else if (a < 0) {
            return -1;
          }
          return 0;
        }
      };
    `;
    const result = computeCyclomaticComplexity([{ path: "foo.cpp", content }]);
    expect(result.avgCyclomaticComplexity).toBe(4);
  });

  it("counts branches in a C# method", () => {
    const content = `
      class Foo {
        int Bar(int a) {
          if (a > 0 && a < 10) {
            return 1;
          } else if (a < 0) {
            return -1;
          }
          return 0;
        }
      }
    `;
    const result = computeCyclomaticComplexity([{ path: "Foo.cs", content }]);
    expect(result.avgCyclomaticComplexity).toBe(4);
  });

  it("flags functions over the complexity-15 threshold", () => {
    const branches = Array.from({ length: 16 }, (_, i) => `if (a === ${i}) { return ${i}; }`).join("\n");
    const content = `function f(a) {\n${branches}\nreturn -1;\n}`;
    const result = computeCyclomaticComplexity([{ path: "a.js", content }]);
    expect(result.functionsOverThreshold).toBe(1);
  });
});

describe("computeCyclomaticComplexityPerFile", () => {
  it("attributes each file's own average complexity, keyed by path", () => {
    const files = [
      { path: "simple.js", content: "function f(a) { return a + 1; }" },
      { path: "branchy.js", content: "function f(a) { if (a) { if (a > 1) { return 1; } } return 0; }" },
    ];
    const result = computeCyclomaticComplexityPerFile(files);
    expect(result.get("simple.js")).toBe(1);
    expect(result.get("branchy.js")).toBeGreaterThan(1);
  });
});
