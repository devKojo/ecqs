import { Worker } from "bullmq";
import { redisConnection } from "@infra/redis/connection";
import { prisma } from "@infra/database/prisma";
import { aiAnalysisQueue } from "@queues/ai.queue";
import type { AnalysisJobData } from "@queues/analysis-job.types";

export const dynamicWorker = new Worker<AnalysisJobData>(
  "ecqs-dynamic-analysis",
  async (job) => {
    const { submissionId, analysisId } = job.data;

    // Placeholder: sandboxed execution implemented in Phase 4
    await prisma.analysisResult.create({
      data: {
        analysisId,
        kind: "dynamic",
        payload: { note: "sandboxed execution not yet implemented" },
      },
    });

    await aiAnalysisQueue.add("analyze", { submissionId, analysisId }, { jobId: analysisId });

    return { jobId: job.id, status: "processed" };
  },
  { connection: redisConnection, concurrency: 2 }
);
