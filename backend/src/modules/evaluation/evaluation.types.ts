import { z } from "zod";

export const createEvaluationSchema = z.object({
  analysisId: z.string().uuid(),
  weights: z.record(z.string(), z.number().positive()).optional(),
});

export type CreateEvaluationInput = z.infer<typeof createEvaluationSchema>;

export interface MetricBreakdownEntry {
  value: number;
  weight: number;
  contribution: number;
}

export interface EvaluationResultDTO {
  evaluationId: string;
  analysisId: string;
  score: number;
  breakdown: Record<string, MetricBreakdownEntry>;
  createdAt: Date;
}
