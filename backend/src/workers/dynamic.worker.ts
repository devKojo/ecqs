import { Worker } from "bullmq";
import type { Prisma } from "@prisma/client";
import { redisConnection } from "@infra/redis/connection";
import { prisma } from "@infra/database/prisma";
import { runDynamicAnalysis } from "@infra/sandbox/docker-sandbox";
import { aiAnalysisQueue } from "@queues/ai.queue";
import type { AnalysisJobData } from "@queues/analysis-job.types";

export const dynamicWorker = new Worker<AnalysisJobData>(
  "ecqs-dynamic-analysis",
  async (job) => {
    const { submissionId, analysisId, repositoryCommit } = job.data;

    const submission = await prisma.submission.findUnique({ where: { id: submissionId } });
    if (!submission) throw new Error(`Submission ${submissionId} not found`);

    let payload: Prisma.InputJsonValue;
    let success = false;

    try {
      const result = await runDynamicAnalysis(submission.sourceUrl);
      success = result.exitCode === 0;
      payload = {
        exitCode: result.exitCode,
        output: result.output,
        durationMs: result.durationMs,
        timedOut: result.timedOut,
      };
    } catch (err) {
      payload = { error: err instanceof Error ? err.message : String(err) };
    }

    await prisma.analysisResult.create({
      data: { analysisId, kind: "dynamic", payload },
    });

    await prisma.metric.create({
      data: { analysisId, name: "dynamicAnalysisSuccess", value: success ? 100 : 0 },
    });

    await aiAnalysisQueue.add("analyze", { submissionId, analysisId, repositoryCommit }, { jobId: analysisId });

    return { jobId: job.id, status: "processed" };
  },
  { connection: redisConnection, concurrency: 2 }
);
