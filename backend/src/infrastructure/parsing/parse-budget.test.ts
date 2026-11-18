import { describe, it, expect } from "vitest";
import { parse, assertWithinParseBudget, SourceTooComplexError } from "./parser";

// `password="` followed by tens of thousands of quote characters makes tree-sitter's error recovery quadratic: it used to
// take 80 s for 40,000 quotes and block the whole API (the parse is synchronous native code).
const pathological = 'password="' + '"'.repeat(60_000);

describe("parse budget", () => {
  it("abandons a pathological parse well inside the budget instead of running for a minute", () => {
    const started = Date.now();
    expect(parse(pathological, "javascript")).toBeNull();
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  it("assertWithinParseBudget throws SourceTooComplexError for it", () => {
    expect(() => assertWithinParseBudget(pathological, "javascript")).toThrow(SourceTooComplexError);
  });

  it("does not poison later parses: normal code still parses after a timeout", () => {
    parse(pathological, "javascript");
    expect(parse("const a = 1;\n", "javascript")).not.toBeNull();
    expect(() => assertWithinParseBudget("const a = 1;\n", "javascript")).not.toThrow();
  });

  it("is a no-op for languages that are not parsed", () => {
    expect(() => assertWithinParseBudget("anything", "ruby")).not.toThrow();
  });
}, 60_000);
