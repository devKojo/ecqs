import fs from "node:fs/promises";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const acquireRepositoryInSandboxMock = vi.fn();
vi.mock("./docker-sandbox", () => ({
  acquireRepositoryInSandbox: (...args: unknown[]) => acquireRepositoryInSandboxMock(...args),
}));

describe("acquireRepository", () => {
  const analysisId = "test-analysis-acquire-idempotency";

  beforeEach(async () => {
    vi.resetModules();
    acquireRepositoryInSandboxMock.mockReset();
    const { workspaceDir } = await import("./workspace-paths");
    await fs.rm(workspaceDir(analysisId), { recursive: true, force: true });
  });

  afterEach(async () => {
    const { workspaceDir } = await import("./workspace-paths");
    await fs.rm(workspaceDir(analysisId), { recursive: true, force: true });
  });

  it("short-circuits without calling Docker when already acquired", async () => {
    const { metaDir, commitShaFile, acquiredSentinelFile } = await import("./workspace-paths");
    await fs.mkdir(metaDir(analysisId), { recursive: true });
    await fs.writeFile(commitShaFile(analysisId), "abc123\n");
    await fs.writeFile(acquiredSentinelFile(analysisId), "");

    const { acquireRepository } = await import("./repo-acquisition");
    const result = await acquireRepository({ analysisId, sourceUrl: "https://example.com/repo.git" });

    expect(result.commitSha).toBe("abc123");
    expect(acquireRepositoryInSandboxMock).not.toHaveBeenCalled();
  });

  it("clones when nothing has been acquired yet", async () => {
    const { commitShaFile, metaDir } = await import("./workspace-paths");
    acquireRepositoryInSandboxMock.mockImplementation(async () => {
      await fs.mkdir(metaDir(analysisId), { recursive: true });
      await fs.writeFile(commitShaFile(analysisId), "def456\n");
      return { exitCode: 0, output: "", durationMs: 1, timedOut: false };
    });

    const { acquireRepository } = await import("./repo-acquisition");
    const result = await acquireRepository({ analysisId, sourceUrl: "https://example.com/repo.git" });

    expect(result.commitSha).toBe("def456");
    expect(acquireRepositoryInSandboxMock).toHaveBeenCalledTimes(1);
  });

  it("throws when the clone fails", async () => {
    acquireRepositoryInSandboxMock.mockResolvedValue({ exitCode: 1, output: "CLONE_FAILED", durationMs: 1, timedOut: false });

    const { acquireRepository, RepositoryAcquisitionError } = await import("./repo-acquisition");
    await expect(acquireRepository({ analysisId, sourceUrl: "https://example.com/repo.git" })).rejects.toThrow(
      RepositoryAcquisitionError
    );
  });

  it("throws CommitCaptureError when the commit could not be recorded", async () => {
    acquireRepositoryInSandboxMock.mockResolvedValue({ exitCode: 1, output: "COMMIT_FAILED", durationMs: 1, timedOut: false });

    const { acquireRepository, CommitCaptureError } = await import("./repo-acquisition");
    await expect(acquireRepository({ analysisId, sourceUrl: "https://example.com/repo.git" })).rejects.toThrow(CommitCaptureError);
  });

  it("throws CommitCaptureError when the commit file is empty", async () => {
    const { commitShaFile, metaDir } = await import("./workspace-paths");
    acquireRepositoryInSandboxMock.mockImplementation(async () => {
      await fs.mkdir(metaDir(analysisId), { recursive: true });
      await fs.writeFile(commitShaFile(analysisId), "");
      return { exitCode: 0, output: "", durationMs: 1, timedOut: false };
    });

    const { acquireRepository, CommitCaptureError } = await import("./repo-acquisition");
    await expect(acquireRepository({ analysisId, sourceUrl: "https://example.com/repo.git" })).rejects.toThrow(CommitCaptureError);
  });
});
