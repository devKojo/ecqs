import type { Prisma } from "@prisma/client";
import { prisma } from "@infra/database/prisma";
import { computeComponentScores, computeEcqs, computeMci, computePri, computeTdri, type ComponentScores } from "@modules/scoring/scoring.service";
import { resolveWeights } from "@modules/weight-profiles/weight-profiles.service";
import { METRIC_VERSION, WEIGHT_VERSION } from "@shared/pipeline-versions";
import type { CreateEvaluationInput, EvaluationResultDTO, MetricBreakdownEntry, RepoAnalysisResultDTO } from "./evaluation.types";
import type { CoverageMetadata } from "./coverage.types";
import type { DynamicTestResult } from "@modules/analysis/dynamic-result.types";

const READY_STATUS = "ANALYSIS_COMPLETE";
// COMPLETED is also accepted so an already-scored analysis can be
// re-evaluated against a different weight profile without re-running the
// whole static/dynamic/AI pipeline.
const EVALUABLE_STATUSES = [READY_STATUS, "COMPLETED"];

export class AnalysisNotFoundError extends Error {
  constructor() {
    super("Analysis not found");
  }
}

export class AnalysisNotReadyError extends Error {
  constructor() {
    super(`Analysis must be in ${READY_STATUS} or COMPLETED status before it can be evaluated`);
  }
}

export class NoMetricsError extends Error {
  constructor() {
    super("No metrics recorded for this analysis");
  }
}

// Maps a ComponentScores key to the corresponding fraction in a
// WeightProfileWeights map ({ms,ais,ss,ts,ds,ps}), and to the flat
// breakdown key the frontend radar chart / metric table expects.
const COMPONENT_KEYS: { component: keyof ComponentScores; weightKey: "ms" | "ais" | "ss" | "ts" | "ds" | "ps" }[] = [
  { component: "maintainability", weightKey: "ms" },
  { component: "architecturalIntegrity", weightKey: "ais" },
  { component: "security", weightKey: "ss" },
  { component: "testing", weightKey: "ts" },
  { component: "documentation", weightKey: "ds" },
  { component: "performance", weightKey: "ps" },
];

function resolveRawWeights(metricNames: string[], overrides?: Record<string, number>): Record<string, number> {
  const weights: Record<string, number> = {};
  for (const name of metricNames) {
    weights[name] = overrides?.[name] ?? 1;
  }
  return weights;
}

export async function evaluateAnalysis(input: CreateEvaluationInput, userId: string): Promise<EvaluationResultDTO> {
  const analysis = await prisma.analysis.findUnique({ where: { id: input.analysisId } });
  if (!analysis) throw new AnalysisNotFoundError();
  if (!EVALUABLE_STATUSES.includes(analysis.status)) throw new AnalysisNotReadyError();

  const metrics = await prisma.metric.findMany({ where: { analysisId: input.analysisId } });
  if (metrics.length === 0) throw new NoMetricsError();

  await prisma.analysis.update({ where: { id: input.analysisId }, data: { status: "EVALUATING" } });

  const componentScores = computeComponentScores(metrics);
  const weightProfileWeights = await resolveWeights(userId, input.weightProfileId);
  const ecqs = computeEcqs(componentScores, weightProfileWeights);
  const mci = computeMci(metrics);
  const tdri = computeTdri(metrics);
  const pri = computePri(componentScores, metrics);

  const breakdown: Record<string, MetricBreakdownEntry> = {};
  for (const { component, weightKey } of COMPONENT_KEYS) {
    const weight = weightProfileWeights[weightKey];
    const value = componentScores[component];
    breakdown[component] = { value, weight, contribution: weight * value };
  }

  // Retained for the existing per-signal detail table: raw metrics keep
  // their old weight=1/contribution=value shape (or the legacy `weights`
  // override), separate from the 6 ECQS component entries above.
  const rawWeights = resolveRawWeights(
    metrics.map((m) => m.name),
    input.weights
  );
  for (const metric of metrics) {
    const weight = rawWeights[metric.name]!;
    breakdown[metric.name] = { value: metric.value, weight, contribution: metric.value * weight };
  }

  await prisma.evaluation.create({
    data: {
      analysisId: input.analysisId,
      weights: weightProfileWeights as Prisma.InputJsonValue,
      metricVersion: METRIC_VERSION,
      weightVersion: WEIGHT_VERSION,
    },
  });

  const ecqsScore = await prisma.eCQSScore.create({
    data: {
      analysisId: input.analysisId,
      score: ecqs,
      breakdown: breakdown as unknown as Prisma.InputJsonValue,
      mci,
      tdri,
      pri,
      metricVersion: METRIC_VERSION,
      weightVersion: WEIGHT_VERSION,
    },
  });

  await prisma.analysis.update({ where: { id: input.analysisId }, data: { status: "COMPLETED" } });

  return {
    evaluationId: ecqsScore.id,
    analysisId: input.analysisId,
    score: ecqsScore.score,
    breakdown,
    mci: ecqsScore.mci,
    tdri: ecqsScore.tdri,
    pri: ecqsScore.pri,
    createdAt: ecqsScore.createdAt,
  };
}

export async function getLatestScore(analysisId: string): Promise<EvaluationResultDTO | null> {
  const ecqsScore = await prisma.eCQSScore.findFirst({
    where: { analysisId },
    orderBy: { createdAt: "desc" },
  });
  if (!ecqsScore) return null;

  const evaluation = await prisma.evaluation.findFirst({
    where: { analysisId },
    orderBy: { id: "desc" },
  });

  return {
    evaluationId: evaluation?.id ?? ecqsScore.id,
    analysisId,
    score: ecqsScore.score,
    breakdown: ecqsScore.breakdown as unknown as Record<string, MetricBreakdownEntry>,
    mci: ecqsScore.mci,
    tdri: ecqsScore.tdri,
    pri: ecqsScore.pri,
    createdAt: ecqsScore.createdAt,
  };
}

export async function getRepoAnalysisResult(analysisId: string): Promise<RepoAnalysisResultDTO | null> {
  const analysis = await prisma.analysis.findUnique({ where: { id: analysisId } });
  if (!analysis) return null;

  const [ecqsScore, dynamicResult, aiResult] = await Promise.all([
    prisma.eCQSScore.findFirst({ where: { analysisId }, orderBy: { createdAt: "desc" } }),
    prisma.analysisResult.findFirst({ where: { analysisId, kind: "dynamic" } }),
    prisma.analysisResult.findFirst({ where: { analysisId, kind: "ai" } }),
  ]);

  const coverage = analysis.coverage as unknown as CoverageMetadata | null;
  const dynamicPayload = dynamicResult?.payload as unknown as DynamicTestResult | undefined;
  const aiPayload = aiResult?.payload as unknown as { reviewedFiles?: string[] } | undefined;

  // Placeholder confidence heuristic: file coverage itself, until a more
  // rigorous statistical-confidence estimate (spec §14/P2) is implemented.
  const confidence = coverage?.fileCoveragePercent ?? null;

  return {
    ecqsScore: ecqsScore?.score ?? null,
    repositoryCommit: analysis.repositoryCommit,
    totalFiles: coverage?.totalFiles ?? null,
    analyzedFiles: coverage?.sampledFiles ?? null,
    fileCoveragePercent: coverage?.fileCoveragePercent ?? null,
    locCoveragePercent: coverage?.locCoveragePercent ?? null,
    samplingMethod: coverage?.samplingMethod ?? null,
    dynamicAnalysisStatus: dynamicPayload?.state ?? null,
    aiReviewFileCount: aiPayload?.reviewedFiles?.length ?? null,
    confidence,
  };
}
