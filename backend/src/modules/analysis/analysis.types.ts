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
  createdAt: Date;
  results: AnalysisResultDTO[];
  metrics: AnalysisMetricDTO[];
}
