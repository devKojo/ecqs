import { describe, it, expect } from "vitest";
import { parseDynamicTestOutput } from "./dynamic-test-detector";

describe("parseDynamicTestOutput", () => {
  it("parses a passing Node run", () => {
    const raw = "ECOSYSTEM:node\n...npm output...\nTEST_STATE:PASS\n";
    const result = parseDynamicTestOutput(raw, false, 0);
    expect(result).toMatchObject({ ecosystem: "node", state: "PASS", reason: null, exitCode: 0 });
  });

  it("parses a failing Python run", () => {
    const raw = "ECOSYSTEM:python\n...pytest output...\nTEST_STATE:FAIL\n";
    const result = parseDynamicTestOutput(raw, false, 1);
    expect(result).toMatchObject({ ecosystem: "python", state: "FAIL" });
  });

  it("reports NOT_DETECTED with a reason when no test config is found", () => {
    const raw = "TEST_STATE:NOT_DETECTED\nREASON:no recognized test configuration found\n";
    const result = parseDynamicTestOutput(raw, false, 0);
    expect(result.state).toBe("NOT_DETECTED");
    expect(result.reason).toBe("no recognized test configuration found");
    expect(result.ecosystem).toBeNull();
  });

  it("reports NOT_SUPPORTED when a Gradle project has no wrapper", () => {
    const raw = "ECOSYSTEM:gradle\nTEST_STATE:NOT_SUPPORTED\nREASON:no ./gradlew wrapper present in this repository\n";
    const result = parseDynamicTestOutput(raw, false, 0);
    expect(result.state).toBe("NOT_SUPPORTED");
    expect(result.ecosystem).toBe("gradle");
  });

  it("never confuses NOT_DETECTED with FAIL", () => {
    const notDetected = parseDynamicTestOutput("TEST_STATE:NOT_DETECTED\n", false, 0);
    const failed = parseDynamicTestOutput("TEST_STATE:FAIL\n", false, 1);
    expect(notDetected.state).not.toBe(failed.state);
  });

  it("overrides to TIMEOUT regardless of any TEST_STATE line already printed", () => {
    const raw = "ECOSYSTEM:go\n";
    const result = parseDynamicTestOutput(raw, true, null);
    expect(result.state).toBe("TIMEOUT");
  });
});
