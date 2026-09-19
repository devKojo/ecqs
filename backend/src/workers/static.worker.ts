import { Worker } from "bullmq";
import { redisConnection } from "@infra/redis/connection";
import { prisma } from "@infra/database/prisma";

interface StaticAnalysisJobData {
  submissionId: string;
  analysisId: string;
}

export const staticWorker = new Worker<StaticAnalysisJobData>(
  "ecqs-static-analysis",
  async (job) => {
    const { analysisId } = job.data;

    await prisma.analysis.update({ where: { id: analysisId }, data: { status: "PROCESSING" } });

    // Placeholder: Tree-sitter parsing + metric generation implemented in Phase 4
    await prisma.analysisResult.create({
      data: {
        analysisId,
        kind: "static",
        payload: { note: "static analysis not yet implemented" },
      },
    });

    await prisma.analysis.update({ where: { id: analysisId }, data: { status: "ANALYSIS_COMPLETE" } });

    return { jobId: job.id, status: "processed" };
  },
  { connection: redisConnection, concurrency: 5 }
);
