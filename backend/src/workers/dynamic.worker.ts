import { Worker } from "bullmq";
import type { Prisma } from "@prisma/client";
import { redisConnection } from "@infra/redis/connection";
import { prisma } from "@infra/database/prisma";
import { runDynamicTestFromWorkspace } from "@infra/sandbox/docker-sandbox";
import { acquireRepository } from "@infra/sandbox/repo-acquisition";
import { registerWorkspaceCleanupOnExhaustion } from "@infra/sandbox/workspace-cleanup";
import { repoDir } from "@infra/sandbox/workspace-paths";
import { DYNAMIC_TEST_SCRIPT, parseDynamicTestOutput, type DynamicTestState } from "@infra/sandbox/dynamic-test-detector";
import { aiAnalysisQueue } from "@queues/ai.queue";
import type { AnalysisJobData } from "@queues/analysis-job.types";

// Only a test run that actually finished is scored. Anything that says nothing about the project's tests -
// no test config (NOT_DETECTED), not runnable here (NOT_SUPPORTED), a failed dependency install, an OOM kill,
// a timeout (install speed and host load decide it, so the same repo could score differently run to run) or a
// worker error - writes no metric row, so scoring.service.ts's existing "neutral 70 for a category with zero
// applicable metrics" default applies. The reason is still stored and shown.
const SCORABLE_STATES: DynamicTestState[] = ["PASS", "FAIL"];

const ERROR_REASON = "the dynamic test stage hit an unexpected error and was skipped";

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
      // The raw error is logged; the stored payload carries a state and reason the UI can show.
      console.error(`Dynamic analysis failed for ${analysisId}`, err);
      payload = { ecosystem: null, state: "ERROR", reason: ERROR_REASON, exitCode: null };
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
