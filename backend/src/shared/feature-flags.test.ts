import { describe, it, expect, afterEach } from "vitest";
import { isRepoAnalysisEnabled } from "./feature-flags";

describe("isRepoAnalysisEnabled", () => {
  const original = process.env.REPO_ANALYSIS_ENABLED;

  afterEach(() => {
    if (original === undefined) delete process.env.REPO_ANALYSIS_ENABLED;
    else process.env.REPO_ANALYSIS_ENABLED = original;
  });

  it("defaults to enabled when unset", () => {
    delete process.env.REPO_ANALYSIS_ENABLED;
    expect(isRepoAnalysisEnabled()).toBe(true);
  });

  it("is disabled only when explicitly set to \"false\"", () => {
    process.env.REPO_ANALYSIS_ENABLED = "false";
    expect(isRepoAnalysisEnabled()).toBe(false);
  });

  it("stays enabled for any other value", () => {
    process.env.REPO_ANALYSIS_ENABLED = "true";
    expect(isRepoAnalysisEnabled()).toBe(true);
  });
});
