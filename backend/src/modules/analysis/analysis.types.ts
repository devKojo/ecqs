import { z } from "zod";

export const requestRefactorSchema = z.object({
  concern: z.string().min(1),
});

export interface AnalysisResultDTO {
  id: string;
  kind: string;
  payload: unknown;
}

export interface AnalysisMetricDTO {
  id: string;
  name: string;
  value: number;
}

export interface AnalysisDetailDTO {
  id: string;
  submissionId: string;
  status: string;
  // Set when status is FAILED: a user-friendly explanation of why.
  failureReason: string | null;
  createdAt: Date;
  results: AnalysisResultDTO[];
  metrics: AnalysisMetricDTO[];
}

export type RequestRefactorInput = z.infer<typeof requestRefactorSchema>;

export interface RefactorResultDTO {
  id: string;
  concern: string;
  file: string;
  explanation: string;
  before: string;
  after: string;
}

export interface AnalysisSummaryDTO {
  id: string;
  submissionId: string;
  status: string;
  createdAt: Date;
  sourceUrl: string | null;
  projectId: string | null;
  projectName: string | null;
  score: number | null;
}
