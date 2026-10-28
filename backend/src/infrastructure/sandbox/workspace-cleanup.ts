import fs from "node:fs/promises";
import type { Worker } from "bullmq";
import type { AnalysisJobData } from "@queues/analysis-job.types";
import { markAnalysisFailed } from "@modules/analysis/analysis-failure";
import { workspaceDir } from "./workspace-paths";

export async function releaseWorkspace(analysisId: string): Promise<void> {
  await fs.rm(workspaceDir(analysisId), { recursive: true, force: true }).catch(() => {});
}

// A permanent job failure (all BullMQ retry attempts exhausted) means no
// later stage in the static->dynamic->AI chain will ever run to release the
// acquired workspace - without this, every hard failure leaks a directory.
// A successful run's own worker is responsible for releasing on the happy
// path (only the AI worker, as the pipeline's last stage, does that).
export function registerWorkspaceCleanupOnExhaustion(worker: Worker<AnalysisJobData>): void {
  worker.on("failed", (job, err) => {
    if (!job) return;
    const maxAttempts = job.opts.attempts ?? 1;
    if (job.attemptsMade >= maxAttempts) {
      void releaseWorkspace(job.data.analysisId);
      // Retries are used up: end the analysis as FAILED with a friendly reason instead of leaving it "processing" forever.
      console.error(`Analysis ${job.data.analysisId} failed permanently`, err);
      void markAnalysisFailed(job.data.analysisId, err).catch((e) => console.error("Could not record analysis failure", e));
    }
  });
}
