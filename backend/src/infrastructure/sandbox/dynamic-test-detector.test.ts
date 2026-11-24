import { describe, it, expect } from "vitest";
import { DYNAMIC_TEST_SCRIPT, parseDynamicTestOutput } from "./dynamic-test-detector";

describe("parseDynamicTestOutput failure states", () => {
  it("reports a timeout with a reason", () => {
    const result = parseDynamicTestOutput("ECOSYSTEM:node\n", true, null);
    expect(result).toMatchObject({ state: "TIMEOUT", ecosystem: "node" });
    expect(result.reason).toMatch(/time limit/);
  });

  it("parses an OOM marker from the script", () => {
    const raw = "ECOSYSTEM:node\nTEST_STATE:OOM\nREASON:the test run was killed\n";
    expect(parseDynamicTestOutput(raw, false, 0)).toMatchObject({ state: "OOM", reason: "the test run was killed" });
  });

  it("treats exit 137 with no marker as OOM, not NOT_DETECTED", () => {
    expect(parseDynamicTestOutput("ECOSYSTEM:node\n", false, 137)).toMatchObject({ state: "OOM" });
  });

  it("parses INSTALL_FAILED separately from FAIL", () => {
    const raw = "ECOSYSTEM:python\nTEST_STATE:INSTALL_FAILED\nREASON:pip install failed (exit 1)\n";
    expect(parseDynamicTestOutput(raw, false, 0)).toMatchObject({ state: "INSTALL_FAILED", reason: "pip install failed (exit 1)" });
  });
});

describe("DYNAMIC_TEST_SCRIPT", () => {
  it("no longer discards pip output", () => {
    expect(DYNAMIC_TEST_SCRIPT).not.toMatch(/pip install[^\n]*\/dev\/null/);
  });

  it("routes every ecosystem's result through report_tests", () => {
    expect(DYNAMIC_TEST_SCRIPT.match(/report_tests \$\?/g)).toHaveLength(5);
    expect(DYNAMIC_TEST_SCRIPT).toContain("TEST_STATE:OOM");
  });
});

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
