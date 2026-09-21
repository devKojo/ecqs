import { Worker } from "bullmq";
import type { Prisma } from "@prisma/client";
import { redisConnection } from "@infra/redis/connection";
import { prisma } from "@infra/database/prisma";
import { runDynamicTestFromWorkspace } from "@infra/sandbox/docker-sandbox";
import { acquireRepository, RepositoryAcquisitionError } from "@infra/sandbox/repo-acquisition";
import { registerWorkspaceCleanupOnExhaustion } from "@infra/sandbox/workspace-cleanup";
import { repoDir } from "@infra/sandbox/workspace-paths";
import { DYNAMIC_TEST_SCRIPT, parseDynamicTestOutput, type DynamicTestState } from "@infra/sandbox/dynamic-test-detector";
import { aiAnalysisQueue } from "@queues/ai.queue";
import type { AnalysisJobData } from "@queues/analysis-job.types";

// A test config that flat-out doesn't exist (NOT_DETECTED) or can't be run
// in this sandbox (NOT_SUPPORTED, e.g. no ./gradlew wrapper) must never be
// scored as a failure - writing no metric row at all lets scoring.service.ts's
// existing "neutral 70 for a category with zero applicable metrics" default
// apply, with zero changes needed to the scoring formula itself.
const SCORABLE_STATES: DynamicTestState[] = ["PASS", "FAIL", "TIMEOUT"];

export const dynamicWorker = new Worker<AnalysisJobData>(
  "ecqs-dynamic-analysis",
  async (job) => {
    const { submissionId, analysisId, repositoryCommit } = job.data;

    const submission = await prisma.submission.findUnique({ where: { id: submissionId } });
    if (!submission) throw new Error(`Submission ${submissionId} not found`);

    let payload: Prisma.InputJsonValue;
    let scorableValue: number | null = null;

    try {
      // acquireRepository is idempotent - the static worker already cloned
      // this analysisId's repo, so this rereads the cached commit rather
      // than re-cloning.
      await acquireRepository({ analysisId, sourceUrl: submission.sourceUrl });
      const result = await runDynamicTestFromWorkspace(repoDir(analysisId), DYNAMIC_TEST_SCRIPT);
      const parsed = parseDynamicTestOutput(result.output, result.timedOut, result.exitCode);

      if (SCORABLE_STATES.includes(parsed.state)) scorableValue = parsed.state === "PASS" ? 100 : 0;

      payload = {
        ecosystem: parsed.ecosystem,
        state: parsed.state,
        reason: parsed.reason,
        exitCode: result.exitCode,
        durationMs: result.durationMs,
        timedOut: result.timedOut,
      };
    } catch (err) {
      const detail = err instanceof RepositoryAcquisitionError ? err.message : err instanceof Error ? err.message : String(err);
      payload = { error: detail };
    }

    await prisma.analysisResult.create({
      data: { analysisId, kind: "dynamic", payload },
    });

    if (scorableValue !== null) {
      await prisma.metric.create({
        data: { analysisId, name: "dynamicAnalysisSuccess", value: scorableValue },
      });
    }

    await aiAnalysisQueue.add("analyze", { submissionId, analysisId, repositoryCommit }, { jobId: analysisId });

    return { jobId: job.id, status: "processed" };
  },
  { connection: redisConnection, concurrency: 2 }
);

registerWorkspaceCleanupOnExhaustion(dynamicWorker);
