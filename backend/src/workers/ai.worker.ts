import { Worker } from "bullmq";
import type { Prisma } from "@prisma/client";
import { redisConnection } from "@infra/redis/connection";
import { prisma } from "@infra/database/prisma";
import { acquireRepository, RepositoryAcquisitionError } from "@infra/sandbox/repo-acquisition";
import { registerWorkspaceCleanupOnExhaustion, releaseWorkspace } from "@infra/sandbox/workspace-cleanup";
import { detectRepoProfile } from "@infra/sandbox/monorepo-detector";
import { repoDir } from "@infra/sandbox/workspace-paths";
import { sampleRepository } from "@infra/sampling/repo-sampler";
import { scoreHotspots, selectHotspotFiles } from "@infra/sampling/hotspot-scoring";
import type { SampledFile } from "@infra/signals/sample-parser";
import { detectSecrets } from "@infra/signals/security-signals";
import { scanOwaspPatterns } from "@infra/security/owasp-patterns";
import { scanApiHazards } from "@infra/security/api-hazards";
import { reviewCodeWithArchitecture } from "@infra/ai/code-review-chain";
import type { AnalysisJobData } from "@queues/analysis-job.types";

function isRetryable(err: unknown): boolean {
  const status = (err as { status?: unknown })?.status;
  if (typeof status === "number") return status === 429 || status >= 500;
  return true; // no status field usually means a network/connection failure
}

// Serializes the sampled files back into the same "----FILE: path----"
// prompt format the LLM has always been shown. The evidence pool here is
// already the hotspot-selected 10-15 file subset (not the full up-to-40
// static sample), so a larger per-file/total budget than the old 25x4000B
// AI-only sample is affordable for fewer, higher-value files.
const AI_PROMPT_BYTE_CAP = 100_000;
const AI_PROMPT_PER_FILE_BYTE_CAP = 8_000;

function buildPromptSample(files: SampledFile[], maxTotalBytes = AI_PROMPT_BYTE_CAP): string {
  let total = 0;
  const parts: string[] = [];
  for (const file of files) {
    const content = file.content.length > AI_PROMPT_PER_FILE_BYTE_CAP ? file.content.slice(0, AI_PROMPT_PER_FILE_BYTE_CAP) : file.content;
    const block = `----FILE: ${file.path}----\n${content}\n`;
    if (total + block.length > maxTotalBytes) break;
    parts.push(block);
    total += block.length;
  }
  return parts.join("");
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

    try {
      // acquireRepository is idempotent - the static worker already cloned
      // this analysisId's repo, so this call just rereads the cached commit
      // SHA rather than re-cloning. Sampling with the SAME commitSha
      // deterministically reproduces the exact same evidence pool the
      // static worker analyzed, satisfying the "static and AI look at the
      // same files" requirement without threading the sample itself
      // through the job queue.
      const { commitSha } = await acquireRepository({ analysisId, sourceUrl: submission.sourceUrl });
      const repoRoot = repoDir(analysisId);
      const profile = await detectRepoProfile(repoRoot);
      const monorepoProjectPaths = profile.isMonorepo ? profile.projects.map((p) => p.path).filter((p) => p !== ".") : undefined;
      const { files } = await sampleRepository({ repoRoot, commitSha, monorepoProjectPaths });

      if (files.length === 0) {
        payload = { error: "Repository has no sampleable source files" };
      } else if (!process.env.LLM_API_KEY) {
        payload = { error: "LLM_API_KEY is not configured" };
      } else {
        // Hotspot-select a 10-15 file subset of the SAME evidence pool
        // static analysis already processed (spec §11/§12), instead of the
        // AI review drawing its own separate sample.
        const secrets = detectSecrets(files);
        const owaspFindings = scanOwaspPatterns(files);
        const hotspotScores = scoreHotspots(files, secrets, owaspFindings, scanApiHazards(files));
        const hotspotFiles = selectHotspotFiles(files, hotspotScores);

        // Quality review and architectural anti-pattern review (spec §7) are
        // a single structured-output call on the same source sample - they
        // used to be two sequential calls sending the identical sample
        // twice, which only doubled tokens/round-trips for no extra signal.
        const sourceSample = buildPromptSample(hotspotFiles);
        const { architecture, ...review } = await reviewCodeWithArchitecture(sourceSample, submission.sourceUrl);
        score = review.score;
        antiPatternCount = architecture.antiPatterns.length;

        payload = { ...review, architecture, reviewedFiles: hotspotFiles.map((f) => f.path) } as unknown as Prisma.InputJsonValue;
      }
    } catch (err) {
      if (err instanceof RepositoryAcquisitionError) {
        payload = { error: "Could not collect a source sample", detail: err.message };
      } else if (isRetryable(err)) {
        throw err;
      } else {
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

    // Last stage of the pipeline - release the shared acquired workspace now
    // that no later stage will ever need it again.
    await releaseWorkspace(analysisId);

    return { jobId: job.id, status: "processed" };
  },
  { connection: redisConnection, concurrency: 3 }
);

registerWorkspaceCleanupOnExhaustion(aiWorker);
