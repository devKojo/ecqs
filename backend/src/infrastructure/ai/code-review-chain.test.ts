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
