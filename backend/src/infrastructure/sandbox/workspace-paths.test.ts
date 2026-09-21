import path from "node:path";
import { describe, it, expect } from "vitest";
import { workspaceDir, repoDir, metaDir, commitShaFile, acquiredSentinelFile } from "./workspace-paths";

describe("workspace path helpers", () => {
  it("nests repo/.ecqs-meta paths consistently under one analysis's workspace dir", () => {
    const analysisId = "abc-123";
    const root = workspaceDir(analysisId);

    expect(repoDir(analysisId)).toBe(path.join(root, "repo"));
    expect(metaDir(analysisId)).toBe(path.join(root, "repo", ".ecqs-meta"));
    expect(commitShaFile(analysisId)).toBe(path.join(root, "repo", ".ecqs-meta", "commit"));
    expect(acquiredSentinelFile(analysisId)).toBe(path.join(root, "repo", ".ecqs-meta", "acquired"));
  });

  it("gives different analyses different workspace directories", () => {
    expect(workspaceDir("a")).not.toBe(workspaceDir("b"));
  });
});
