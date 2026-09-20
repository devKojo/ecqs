import { Worker } from "bullmq";
import type { Prisma } from "@prisma/client";
import { redisConnection } from "@infra/redis/connection";
import { prisma } from "@infra/database/prisma";
import { collectSourceSample } from "@infra/sandbox/docker-sandbox";
import { assessArchitecture, reviewCode } from "@infra/ai/code-review-chain";
import type { AnalysisJobData } from "@queues/analysis-job.types";

function isRetryable(err: unknown): boolean {
  const status = (err as { status?: unknown })?.status;
  if (typeof status === "number") return status === 429 || status >= 500;
  return true; // no status field usually means a network/connection failure
}

export const aiWorker = new Worker<AnalysisJobData>(
  "ecqs-ai-analysis",
  async (job) => {
    const { submissionId, analysisId } = job.data;

    const submission = await prisma.submission.findUnique({ where: { id: submissionId } });
    if (!submission) throw new Error(`Submission ${submissionId} not found`);

    let payload: Prisma.InputJsonValue;
    let score = 0;
    let antiPatternCount = 0;

    const sample = await collectSourceSample(submission.sourceUrl);

    if (sample.exitCode !== 0 || sample.output.includes("NO_SAMPLEABLE_FILES")) {
      payload = { error: "Could not collect a source sample", detail: sample.output };
    } else if (!process.env.LLM_API_KEY) {
      payload = { error: "LLM_API_KEY is not configured" };
    } else {
      try {
        const review = await reviewCode(sample.output, submission.sourceUrl);
        score = review.score;

        // Lightweight ARCHITECTURAL_REVIEW (spec §7) — feeds AIS's anti-pattern
        // penalty term with real semantic findings. A failure here degrades to
        // zero anti-patterns rather than failing the whole AI stage: it's a
        // secondary signal, not the primary review.
        let architecture: { antiPatterns: unknown[]; confidence: number } = { antiPatterns: [], confidence: 0 };
        try {
          architecture = await assessArchitecture(sample.output, submission.sourceUrl);
        } catch (err) {
          if (isRetryable(err)) throw err;
        }
        antiPatternCount = architecture.antiPatterns.length;

        payload = { ...review, architecture } as unknown as Prisma.InputJsonValue;
      } catch (err) {
        if (isRetryable(err)) throw err;
        payload = { error: err instanceof Error ? err.message : String(err) };
      }
    }

    await prisma.analysisResult.create({
      data: { analysisId, kind: "ai", payload },
    });

    await prisma.metric.createMany({
      data: [
        { analysisId, name: "aiQualityScore", value: score },
        { analysisId, name: "aiAntiPatternCount", value: antiPatternCount },
      ],
    });

    await prisma.analysis.update({ where: { id: analysisId }, data: { status: "ANALYSIS_COMPLETE" } });

    return { jobId: job.id, status: "processed" };
  },
  { connection: redisConnection, concurrency: 3 }
);
