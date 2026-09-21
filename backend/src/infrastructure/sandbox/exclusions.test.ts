import { describe, it, expect } from "vitest";
import { isExcludedDirectoryName, isTestFilePath, EXCLUDED_DIRECTORY_NAMES } from "./exclusions";

describe("isExcludedDirectoryName", () => {
  it("excludes every documented directory name", () => {
    for (const name of EXCLUDED_DIRECTORY_NAMES) {
      expect(isExcludedDirectoryName(name)).toBe(true);
    }
  });

  it("does not exclude an ordinary source directory", () => {
    expect(isExcludedDirectoryName("src")).toBe(false);
    expect(isExcludedDirectoryName("payments")).toBe(false);
  });
});

describe("isTestFilePath", () => {
  it("matches .test. and .spec. files", () => {
    expect(isTestFilePath("src/foo.test.ts")).toBe(true);
    expect(isTestFilePath("src/foo.spec.js")).toBe(true);
  });

  it("does not match ordinary source files", () => {
    expect(isTestFilePath("src/foo.ts")).toBe(false);
    expect(isTestFilePath("src/testing-utils.ts")).toBe(false);
  });
});
