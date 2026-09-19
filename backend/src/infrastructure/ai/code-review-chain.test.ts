import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const invokeMock = vi.fn();
const withStructuredOutputMock = vi.fn(() => ({ invoke: invokeMock }));

vi.mock("@langchain/groq", () => ({
  ChatGroq: vi.fn().mockImplementation(() => ({
    withStructuredOutput: withStructuredOutputMock,
  })),
}));

describe("reviewCode", () => {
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
    const { reviewCode } = await import("./code-review-chain");

    await expect(reviewCode("sample", "https://github.com/example/repo")).rejects.toThrow(
      "LLM_API_KEY is not configured"
    );
  });

  it("invokes the structured-output model with system + user messages", async () => {
    process.env.LLM_API_KEY = "test-key";
    invokeMock.mockResolvedValue({
      score: 82,
      summary: "Solid, readable code.",
      strengths: ["Clear naming"],
      concerns: ["Missing tests for edge cases"],
    });

    const { reviewCode } = await import("./code-review-chain");
    const result = await reviewCode("----FILE: index.js----\nmodule.exports = {}", "https://github.com/example/repo");

    expect(result.score).toBe(82);
    expect(invokeMock).toHaveBeenCalledTimes(1);
    const [messages] = invokeMock.mock.calls[0];
    expect(messages[0].role).toBe("system");
    expect(messages[1].role).toBe("user");
    expect(messages[1].content).toContain("https://github.com/example/repo");
  });
});
