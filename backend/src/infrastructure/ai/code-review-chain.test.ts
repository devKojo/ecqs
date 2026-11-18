import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const invokeMock = vi.fn();
const withStructuredOutputMock = vi.fn(() => ({ invoke: invokeMock }));

vi.mock("@langchain/groq", () => ({
  ChatGroq: vi.fn().mockImplementation(() => ({
    withStructuredOutput: withStructuredOutputMock,
  })),
}));

describe("reviewCodeWithArchitecture", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    invokeMock.mockReset();
    withStructuredOutputMock.mockClear();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("throws when LLM_API_KEY is not configured", async () => {
    delete process.env.LLM_API_KEY;
    const { reviewCodeWithArchitecture } = await import("./code-review-chain");

    await expect(reviewCodeWithArchitecture("sample", "https://github.com/example/repo")).rejects.toThrow(
      "LLM_API_KEY is not configured"
    );
  });

  it("invokes a single structured-output call with system + user messages, returning both review and architecture", async () => {
    process.env.LLM_API_KEY = "test-key";
    invokeMock.mockResolvedValue({
      score: 82,
      summary: "Solid, readable code.",
      strengths: ["Clear naming"],
      concerns: ["Missing tests for edge cases"],
      architecture: { antiPatterns: [], confidence: 0.8 },
    });

    const { reviewCodeWithArchitecture } = await import("./code-review-chain");
    const result = await reviewCodeWithArchitecture("----FILE: index.js----\nmodule.exports = {}", "https://github.com/example/repo");

    expect(result.score).toBe(82);
    expect(result.architecture.confidence).toBe(0.8);
    expect(invokeMock).toHaveBeenCalledTimes(1);
    const [messages] = invokeMock.mock.calls[0];
    expect(messages[0].role).toBe("system");
    expect(messages[1].role).toBe("user");
    expect(messages[1].content).toContain("https://github.com/example/repo");
  });
});

describe("compareSnippets / refactorSnippet size cap", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    invokeMock.mockReset();
    withStructuredOutputMock.mockClear();
    process.env.LLM_API_KEY = "test-key";
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it("truncates an oversized source before sending it to the model", async () => {
    invokeMock.mockResolvedValue({ winner: "tie", summary: "tie", differences: [] });
    const { compareSnippets } = await import("./code-review-chain");

    const hugeCode = "x".repeat(20_000);
    await compareSnippets(
      { filename: "a.js", language: "javascript", code: hugeCode },
      { filename: "b.js", language: "javascript", code: "short" }
    );

    const [messages] = invokeMock.mock.calls[0];
    const content = messages[1].content as string;
    expect(content.length).toBeLessThan(hugeCode.length);
    expect(content).toContain("...[truncated]");
    expect(content).toContain("short");
  });

  it("leaves an ordinary-sized source untouched", async () => {
    invokeMock.mockResolvedValue({ suggestions: [{ issue: "x", severity: "LOW", explanation: "y", before: "a", after: "b" }] });
    const { refactorSnippet } = await import("./code-review-chain");

    const code = "const x = 1;";
    await refactorSnippet(code, "javascript", "a.js");

    const [messages] = invokeMock.mock.calls[0];
    expect(messages[1].content).not.toContain("...[truncated]");
    expect(messages[1].content).toContain(code);
  });

  it("returns every suggestion from a single call, capped at 10", async () => {
    const many = Array.from({ length: 14 }, (_, i) => ({ issue: `issue ${i}`, severity: "MEDIUM", explanation: "e", before: "const x", after: "let x" }));
    invokeMock.mockResolvedValue({ suggestions: many });
    const { refactorSnippet } = await import("./code-review-chain");

    const result = await refactorSnippet("const x = 1;", "javascript", "a.js");

    expect(invokeMock).toHaveBeenCalledTimes(1);
    expect(result.suggestions).toHaveLength(10);
    expect(result.suggestions[0]!.issue).toBe("issue 0");
  });

  describe("escapeControlChars", () => {
    it("turns control characters into visible escapes but leaves tab, newline and carriage return alone", async () => {
      const { escapeControlChars } = await import("./code-review-chain");
      expect(escapeControlChars("a\u0001b\u0007c\u007fd")).toBe("a\\u0001b\\u0007c\\u007fd");
      expect(escapeControlChars("a\tb\nc\r\nd")).toBe("a\tb\nc\r\nd");
    });
  });

  describe("normaliseSnippetSuggestions", () => {
    const sug = (issue: string, severity: "LOW" | "MEDIUM" | "HIGH", before: string) => ({ issue, severity, explanation: "e", before, after: "x" });

    it("drops suggestions whose `before` is not in the code (they could not be applied)", async () => {
      const { normaliseSnippetSuggestions } = await import("./code-review-chain");
      const out = normaliseSnippetSuggestions("const a = 1;\nfoo(a);", [sug("real", "HIGH", "foo(a)"), sug("invented", "HIGH", "bar(b)"), sug("blank", "LOW", "   ")]);
      expect(out.map((s) => s.issue)).toEqual(["real"]);
    });

    it("matches `before` across whitespace differences", async () => {
      const { normaliseSnippetSuggestions } = await import("./code-review-chain");
      const out = normaliseSnippetSuggestions("if (a) {\n    run();\n}", [sug("ws", "LOW", "if (a) { run(); }")]);
      expect(out).toHaveLength(1);
    });

    it("orders most severe first and keeps the model's order within a severity", async () => {
      const { normaliseSnippetSuggestions } = await import("./code-review-chain");
      const code = "a b c d e";
      const out = normaliseSnippetSuggestions(code, [sug("m1", "MEDIUM", "a"), sug("l1", "LOW", "b"), sug("h1", "HIGH", "c"), sug("m2", "MEDIUM", "d"), sug("h2", "HIGH", "e")]);
      expect(out.map((s) => s.issue)).toEqual(["h1", "h2", "m1", "m2", "l1"]);
    });
  });
});
