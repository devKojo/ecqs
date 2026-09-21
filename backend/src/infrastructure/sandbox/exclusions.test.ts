import { describe, it, expect } from "vitest";
import { isExcludedDirectoryName, EXCLUDED_DIRECTORY_NAMES } from "./exclusions";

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
