import fs from "node:fs/promises";
import { EventEmitter } from "node:events";
import { describe, it, expect, afterEach, vi } from "vitest";
import type { Worker } from "bullmq";
import type { AnalysisJobData } from "@queues/analysis-job.types";
import { releaseWorkspace, registerWorkspaceCleanupOnExhaustion } from "./workspace-cleanup";
import { workspaceDir } from "./workspace-paths";

const analysisId = "test-analysis-cleanup";

describe("releaseWorkspace", () => {
  afterEach(async () => {
    await fs.rm(workspaceDir(analysisId), { recursive: true, force: true });
  });

  it("removes the workspace directory", async () => {
    await fs.mkdir(workspaceDir(analysisId), { recursive: true });
    await releaseWorkspace(analysisId);
    await expect(fs.access(workspaceDir(analysisId))).rejects.toThrow();
  });

  it("is a no-op when the directory does not exist", async () => {
    await expect(releaseWorkspace(analysisId)).resolves.toBeUndefined();
  });
});

function fakeWorker(): Worker<AnalysisJobData> {
  return new EventEmitter() as unknown as Worker<AnalysisJobData>;
}

describe("registerWorkspaceCleanupOnExhaustion", () => {
  afterEach(async () => {
    await fs.rm(workspaceDir(analysisId), { recursive: true, force: true });
  });

  it("releases the workspace once retries are exhausted", async () => {
    await fs.mkdir(workspaceDir(analysisId), { recursive: true });
    const worker = fakeWorker();
    registerWorkspaceCleanupOnExhaustion(worker);

    (worker as unknown as EventEmitter).emit("failed", {
      data: { analysisId },
      attemptsMade: 3,
      opts: { attempts: 3 },
    });

    // The handler releases asynchronously (fire-and-forget), so poll instead of sleeping a fixed time.
    await vi.waitFor(async () => {
      await expect(fs.access(workspaceDir(analysisId))).rejects.toThrow();
    });
  });

  it("does not release the workspace while retries remain", async () => {
    await fs.mkdir(workspaceDir(analysisId), { recursive: true });
    const worker = fakeWorker();
    registerWorkspaceCleanupOnExhaustion(worker);

    (worker as unknown as EventEmitter).emit("failed", {
      data: { analysisId },
      attemptsMade: 1,
      opts: { attempts: 3 },
    });

    await new Promise((r) => setTimeout(r, 10));
    await expect(fs.access(workspaceDir(analysisId))).resolves.toBeUndefined();
  });
});
