import { prisma } from "@infra/database/prisma";
import type { AnalysisDetailDTO } from "./analysis.types";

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
    createdAt: analysis.createdAt,
    results: results.map((r) => ({ id: r.id, kind: r.kind, payload: r.payload })),
    metrics: metrics.map((m) => ({ id: m.id, name: m.name, value: m.value })),
  };
}
