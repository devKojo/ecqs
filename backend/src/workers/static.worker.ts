import { Worker } from "bullmq";
import { redisConnection } from "@infra/redis/connection";
import { prisma } from "@infra/database/prisma";
import { dynamicAnalysisQueue } from "@queues/dynamic.queue";
import type { AnalysisJobData } from "@queues/analysis-job.types";

export const staticWorker = new Worker<AnalysisJobData>(
  "ecqs-static-analysis",
  async (job) => {
    const { submissionId, analysisId } = job.data;

    await prisma.analysis.update({ where: { id: analysisId }, data: { status: "PROCESSING" } });

    // Placeholder: Tree-sitter parsing + metric generation implemented in Phase 4
    await prisma.analysisResult.create({
      data: {
        analysisId,
        kind: "static",
        payload: { note: "static analysis not yet implemented" },
      },
    });

    await dynamicAnalysisQueue.add("analyze", { submissionId, analysisId }, { jobId: analysisId });

    return { jobId: job.id, status: "processed" };
  },
  { connection: redisConnection, concurrency: 5 }
);
