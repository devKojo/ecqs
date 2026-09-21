import { describe, it, expect } from "vitest";
import { extractImportSpecifiers } from "./import-extractor";

describe("extractImportSpecifiers", () => {
  it("extracts relative ES module imports", () => {
    const content = `import { foo } from "./foo";\nimport bar from "../bar";\n`;
    expect(extractImportSpecifiers("src/index.ts", content)).toEqual(["./foo", "../bar"]);
  });

  it("extracts relative require() calls", () => {
    const content = `const foo = require("./foo");`;
    expect(extractImportSpecifiers("src/index.js", content)).toEqual(["./foo"]);
  });

  it("ignores non-relative (package) imports", () => {
    const content = `import express from "express";\nimport { foo } from "./foo";`;
    expect(extractImportSpecifiers("src/index.ts", content)).toEqual(["./foo"]);
  });

  it("normalizes Python relative imports to slash form", () => {
    const content = `from .foo import bar\nfrom ..pkg.baz import qux\n`;
    expect(extractImportSpecifiers("app/mod.py", content)).toEqual(["./foo", "../pkg/baz"]);
  });

  it("extracts C/C++ local #include paths", () => {
    const content = `#include "foo.h"\n#include <stdio.h>\n`;
    expect(extractImportSpecifiers("src/main.c", content)).toEqual(["foo.h"]);
  });

  it("returns nothing for an unsupported extension (Java/Go absolute imports)", () => {
    const content = `import com.foo.Bar;`;
    expect(extractImportSpecifiers("src/Main.java", content)).toEqual([]);
  });
});
