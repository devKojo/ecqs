import { describe, expect, it } from "vitest";
import { parse } from "./parser";

function jsSource(minChars: number): string {
  let s = "";
  for (let i = 0; s.length < minChars; i++) s += `function f${i}(a) {\n  return a + ${i};\n}\n`;
  return s;
}

describe("parse", () => {
  it("parses a source far above tree-sitter's 32 KiB default buffer (the silent failure behind the inflated scores)", () => {
    const code = jsSource(100_000);
    expect(code.length).toBeGreaterThan(100_000);
    const tree = parse(code, "javascript");
    expect(tree).not.toBeNull();
    expect(tree!.rootNode.hasError).toBe(false);
    // The whole input was read, not a truncated prefix: the last function is in the tree.
    expect(tree!.rootNode.descendantsOfType("function_declaration").length).toBe((code.match(/^function /gm) ?? []).length);
  });

  it("parses a source at the 200,000-character Workspace limit", () => {
    const code = jsSource(199_000).slice(0, 200_000);
    expect(code.length).toBeLessThanOrEqual(200_000);
    expect(parse(code, "javascript")).not.toBeNull();
  });

  it("parses 200,000 multi-byte characters (600,000 bytes) instead of skipping them as oversize", () => {
    const code = `// ${"漢".repeat(199_960)}\nfunction f() { return 1; }\n`;
    expect(code.length).toBeLessThanOrEqual(200_000);
    expect(Buffer.byteLength(code, "utf8")).toBeGreaterThan(500_000);
    const tree = parse(code, "javascript");
    expect(tree).not.toBeNull();
    expect(tree!.rootNode.descendantsOfType("function_declaration")).toHaveLength(1);
  });

  it("still returns null for a language it does not parse, and for sources beyond the byte guard", () => {
    expect(parse("{}", "json")).toBeNull();
    expect(parse("x".repeat(1_000_001), "javascript")).toBeNull();
  });

  it("reuses the parse for the same text and language, and re-parses when either changes", () => {
    const code = "function a() { return 1; }\n";
    const first = parse(code, "javascript");
    expect(parse(code, "javascript")).toBe(first);
    const other = parse("function b() { return 2; }\n", "javascript");
    expect(other).not.toBe(first);
    expect(other!.rootNode.text).toContain("function b");
    // The same text in a different language is not served from the JavaScript entry.
    expect(parse("function b() { return 2; }\n", "typescript")).not.toBe(other);
  });
});
