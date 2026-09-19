import { Worker } from "bullmq";
import { redisConnection } from "@infra/redis/connection";
import { prisma } from "@infra/database/prisma";
import type { AnalysisJobData } from "@queues/analysis-job.types";

export const aiWorker = new Worker<AnalysisJobData>(
  "ecqs-ai-analysis",
  async (job) => {
    const { analysisId } = job.data;

    // Placeholder: LLM-based evaluation (LangChain + LLM_API_KEY) implemented in Phase 4
    await prisma.analysisResult.create({
      data: {
        analysisId,
        kind: "ai",
        payload: { note: "LLM-based evaluation not yet implemented" },
      },
    });

    await prisma.analysis.update({ where: { id: analysisId }, data: { status: "ANALYSIS_COMPLETE" } });

    return { jobId: job.id, status: "processed" };
  },
  { connection: redisConnection, concurrency: 3 }
);
