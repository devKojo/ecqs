import type { Prisma } from "@prisma/client";
import { prisma } from "@infra/database/prisma";
import type { CreateEvaluationInput, EvaluationResultDTO, MetricBreakdownEntry } from "./evaluation.types";

const READY_STATUS = "ANALYSIS_COMPLETE";

export class AnalysisNotFoundError extends Error {
  constructor() {
    super("Analysis not found");
  }
}

export class AnalysisNotReadyError extends Error {
  constructor() {
    super(`Analysis must be in ${READY_STATUS} status before it can be evaluated`);
  }
}

export class NoMetricsError extends Error {
  constructor() {
    super("No metrics recorded for this analysis");
  }
}

function resolveWeights(metricNames: string[], overrides?: Record<string, number>): Record<string, number> {
  const weights: Record<string, number> = {};
  for (const name of metricNames) {
    weights[name] = overrides?.[name] ?? 1;
  }
  return weights;
}

export async function evaluateAnalysis(input: CreateEvaluationInput): Promise<EvaluationResultDTO> {
  const analysis = await prisma.analysis.findUnique({ where: { id: input.analysisId } });
  if (!analysis) throw new AnalysisNotFoundError();
  if (analysis.status !== READY_STATUS) throw new AnalysisNotReadyError();

  const metrics = await prisma.metric.findMany({ where: { analysisId: input.analysisId } });
  if (metrics.length === 0) throw new NoMetricsError();

  const weights = resolveWeights(
    metrics.map((m) => m.name),
    input.weights
  );
  const totalWeight = Object.values(weights).reduce((sum, weight) => sum + weight, 0);

  await prisma.analysis.update({ where: { id: input.analysisId }, data: { status: "EVALUATING" } });

  const breakdown: Record<string, MetricBreakdownEntry> = {};
  let weightedSum = 0;
  for (const metric of metrics) {
    const weight = weights[metric.name];
    const contribution = (metric.value * weight) / totalWeight;
    breakdown[metric.name] = { value: metric.value, weight, contribution };
    weightedSum += contribution;
  }

  const evaluation = await prisma.evaluation.create({
    data: { analysisId: input.analysisId, weights: weights as Prisma.InputJsonValue },
  });

  const ecqsScore = await prisma.eCQSScore.create({
    data: {
      analysisId: input.analysisId,
      score: weightedSum,
      breakdown: breakdown as unknown as Prisma.InputJsonValue,
    },
  });

  await prisma.analysis.update({ where: { id: input.analysisId }, data: { status: "COMPLETED" } });

  return {
    evaluationId: evaluation.id,
    analysisId: input.analysisId,
    score: ecqsScore.score,
    breakdown,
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
    evaluationId: evaluation?.id ?? "",
    analysisId,
    score: ecqsScore.score,
    breakdown: ecqsScore.breakdown as unknown as Record<string, MetricBreakdownEntry>,
    createdAt: ecqsScore.createdAt,
  };
}
