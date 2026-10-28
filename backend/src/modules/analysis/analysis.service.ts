import type { Prisma } from "@prisma/client";
import { prisma } from "@infra/database/prisma";
import { collectSourceSample } from "@infra/sandbox/docker-sandbox";
import { suggestRefactor, suggestRefactorsForConcerns } from "@infra/ai/code-review-chain";
import { FAILURE_RESULT_KIND, friendlyFailureReason } from "./analysis-failure";
import type { AnalysisDetailDTO, AnalysisSummaryDTO, RefactorResultDTO } from "./analysis.types";

const MAX_CONCERNS_PER_REQUEST = 10;
const READY_STATUSES = new Set(["ANALYSIS_COMPLETE", "EVALUATING", "COMPLETED"]);

export class AnalysisNotFoundError extends Error {
  constructor() {
    super("Analysis not found");
  }
}

export class AnalysisNotReadyError extends Error {
  constructor() {
    super("Analysis has not finished the code-analysis stage yet");
  }
}

export class SourceUnavailableError extends Error {
  constructor(detail: string) {
    super(`Could not read source for this analysis: ${detail}`);
  }
}

function failureReasonFrom(results: { kind: string; payload: unknown }[]): string {
  const failure = results.find((r) => r.kind === FAILURE_RESULT_KIND);
  const reason = (failure?.payload as { reason?: unknown } | undefined)?.reason;
  return typeof reason === "string" && reason ? reason : friendlyFailureReason(null);
}

export async function getAnalysisDetail(id: string): Promise<AnalysisDetailDTO | null> {
  const analysis = await prisma.analysis.findUnique({ where: { id } });
  if (!analysis) return null;

  const [results, metrics] = await Promise.all([
    prisma.analysisResult.findMany({ where: { analysisId: id } }),
    prisma.metric.findMany({ where: { analysisId: id } }),
  ]);

  return {
    id: analysis.id,
    submissionId: analysis.submissionId,
    status: analysis.status,
    failureReason: analysis.status === "FAILED" ? failureReasonFrom(results) : null,
    createdAt: analysis.createdAt,
    results: results.filter((r) => r.kind !== FAILURE_RESULT_KIND).map((r) => ({ id: r.id, kind: r.kind, payload: r.payload })),
    metrics: metrics.map((m) => ({ id: m.id, name: m.name, value: m.value })),
  };
}

export async function listAnalyses(ownerId: string): Promise<AnalysisSummaryDTO[]> {
  // Walk the ownership chain from the user's own projects downward, instead
  // of listing every Analysis in the table and filtering after the fact -
  // this is the query-level equivalent of the per-resource ownership check
  // used elsewhere (project-access.ts), just batched for a list endpoint.
  const projects = await prisma.project.findMany({ where: { ownerId } });
  if (projects.length === 0) return [];
  const projectById = new Map(projects.map((p) => [p.id, p]));

  const submissions = await prisma.submission.findMany({ where: { projectId: { in: projects.map((p) => p.id) } } });
  if (submissions.length === 0) return [];
  const submissionById = new Map(submissions.map((s) => [s.id, s]));

  const analyses = await prisma.analysis.findMany({
    where: { submissionId: { in: submissions.map((s) => s.id) } },
    orderBy: { createdAt: "desc" },
  });
  if (analyses.length === 0) return [];

  const scores = await prisma.eCQSScore.findMany({
    where: { analysisId: { in: analyses.map((a) => a.id) } },
    orderBy: { createdAt: "desc" },
  });
  const latestScoreByAnalysis = new Map<string, number>();
  for (const score of scores) {
    if (!latestScoreByAnalysis.has(score.analysisId)) latestScoreByAnalysis.set(score.analysisId, score.score);
  }

  return analyses.map((analysis) => {
    const submission = submissionById.get(analysis.submissionId);
    const project = submission ? projectById.get(submission.projectId) : undefined;
    return {
      id: analysis.id,
      submissionId: analysis.submissionId,
      status: analysis.status,
      createdAt: analysis.createdAt,
      sourceUrl: submission?.sourceUrl ?? null,
      projectId: project?.id ?? null,
      projectName: project?.name ?? null,
      score: latestScoreByAnalysis.get(analysis.id) ?? null,
    };
  });
}

export async function generateRefactorSuggestion(analysisId: string, concern: string): Promise<RefactorResultDTO> {
  const analysis = await prisma.analysis.findUnique({ where: { id: analysisId } });
  if (!analysis) throw new AnalysisNotFoundError();
  if (!READY_STATUSES.has(analysis.status)) throw new AnalysisNotReadyError();

  const submission = await prisma.submission.findUnique({ where: { id: analysis.submissionId } });
  if (!submission) throw new AnalysisNotFoundError();

  const sample = await collectSourceSample(submission.sourceUrl);
  if (sample.exitCode !== 0 || sample.output.includes("NO_SAMPLEABLE_FILES")) {
    throw new SourceUnavailableError(sample.output.slice(0, 200));
  }

  const suggestion = await suggestRefactor(sample.output, submission.sourceUrl, concern);

  const record = await prisma.analysisResult.create({
    data: {
      analysisId,
      kind: "refactor",
      payload: { concern, ...suggestion } as Prisma.InputJsonValue,
    },
  });

  return { id: record.id, concern, ...suggestion };
}

// Generates a fix for every concern in the analysis's AI review in one pass
// and saves each as its own "refactor" result, same shape as the single-concern
// path, so the saved-suggestions list keeps working unchanged.
export async function generateAllRefactorSuggestions(analysisId: string): Promise<RefactorResultDTO[]> {
  const analysis = await prisma.analysis.findUnique({ where: { id: analysisId } });
  if (!analysis) throw new AnalysisNotFoundError();
  if (!READY_STATUSES.has(analysis.status)) throw new AnalysisNotReadyError();

  const submission = await prisma.submission.findUnique({ where: { id: analysis.submissionId } });
  if (!submission) throw new AnalysisNotFoundError();

  const aiResult = await prisma.analysisResult.findFirst({ where: { analysisId, kind: "ai" } });
  const concerns = ((aiResult?.payload as { concerns?: unknown } | null)?.concerns ?? []) as unknown[];
  const concernList = concerns.filter((c): c is string => typeof c === "string" && c.trim().length > 0).slice(0, MAX_CONCERNS_PER_REQUEST);
  if (concernList.length === 0) return [];

  const sample = await collectSourceSample(submission.sourceUrl);
  if (sample.exitCode !== 0 || sample.output.includes("NO_SAMPLEABLE_FILES")) {
    throw new SourceUnavailableError(sample.output.slice(0, 200));
  }

  const suggestions = await suggestRefactorsForConcerns(sample.output, submission.sourceUrl, concernList);

  return Promise.all(
    suggestions.map(async (suggestion) => {
      const record = await prisma.analysisResult.create({
        data: { analysisId, kind: "refactor", payload: suggestion as Prisma.InputJsonValue },
      });
      return { id: record.id, ...suggestion };
    })
  );
}
