export interface AnalysisJobData {
  submissionId: string;
  analysisId: string;
  // Populated by the static worker after single-repository acquisition,
  // then threaded through dynamic->AI unchanged - avoids every stage
  // needing its own DB round-trip just to learn which commit was analyzed.
  repositoryCommit?: string;
}
