import { z } from "zod";

export const createEvaluationSchema = z.object({
  analysisId: z.string().uuid(),
  weightProfileId: z.string().uuid().optional(),
  // Legacy raw per-metric weight override, applied only to the detail
  // breakdown entries (not the ECQS composite itself, which always uses the
  // resolved 6-component weight profile).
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
  mci: number | null;
  tdri: number | null;
  pri: number | null;
  createdAt: Date;
}

// Assembled result-format response (spec §24): the ECQS score alongside
// enough context to know how representative it is - never present a
// sampled metric as if it measured the whole repository.
export interface RepoAnalysisResultDTO {
  ecqsScore: number | null;
  repositoryCommit: string | null;
  totalFiles: number | null;
  analyzedFiles: number | null;
  fileCoveragePercent: number | null;
  locCoveragePercent: number | null;
  samplingMethod: string | null;
  dynamicAnalysisStatus: string | null;
  aiReviewFileCount: number | null;
  confidence: number | null;
}
