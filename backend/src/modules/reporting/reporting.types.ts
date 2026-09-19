export interface ReportDTO {
  id: string;
  analysisId: string;
  s3Key: string;
}

export interface ReportDownloadDTO extends ReportDTO {
  downloadUrl: string;
}
