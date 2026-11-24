import { describe, it, expect } from "vitest";
import { ACQUIRE_SCRIPT } from "./docker-sandbox";

describe("ACQUIRE_SCRIPT", () => {
  it("reads the commit with safe.directory so bind mounts owned by another uid don't trip git", () => {
    expect(ACQUIRE_SCRIPT).toContain("safe.directory='*'");
  });

  it("fails loudly instead of writing an empty commit file", () => {
    const failIdx = ACQUIRE_SCRIPT.indexOf("COMMIT_FAILED");
    expect(failIdx).toBeGreaterThan(-1);
    expect(failIdx).toBeLessThan(ACQUIRE_SCRIPT.indexOf("touch .ecqs-meta/acquired"));
    expect(ACQUIRE_SCRIPT).not.toMatch(/rev-parse HEAD > /);
  });
});
