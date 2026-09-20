import { randomUUID } from "node:crypto";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { prisma } from "@infra/database/prisma";
import { s3Client } from "@infra/storage/s3";
import type { ReportDTO, ReportDownloadDTO } from "./reporting.types";

const READY_STATUS = "COMPLETED";
const DOWNLOAD_URL_TTL_SECONDS = 15 * 60;

export class AnalysisNotFoundError extends Error {
  constructor() {
    super("Analysis not found");
  }
}

export class AnalysisNotReadyError extends Error {
  constructor() {
    super(`Analysis must be in ${READY_STATUS} status before a report can be generated`);
  }
}

export class ScoreNotFoundError extends Error {
  constructor() {
    super("No ECQS score found for this analysis");
  }
}

function bucketName(): string {
  const bucket = process.env.S3_BUCKET;
  if (!bucket) throw new Error("S3_BUCKET is not configured");
  return bucket;
}

function toDTO(id: string, analysisId: string, s3Key: string): ReportDTO {
  return { id, analysisId, s3Key };
}

export async function generateReport(analysisId: string): Promise<ReportDTO> {
  const analysis = await prisma.analysis.findUnique({ where: { id: analysisId } });
  if (!analysis) throw new AnalysisNotFoundError();
  if (analysis.status !== READY_STATUS) throw new AnalysisNotReadyError();

  const score = await prisma.eCQSScore.findFirst({
    where: { analysisId },
    orderBy: { createdAt: "desc" },
  });
  if (!score) throw new ScoreNotFoundError();

  const metrics = await prisma.metric.findMany({ where: { analysisId } });

  // The metrics above only carry aggregate counts (e.g.
  // dependencyVulnHighCount) - the actual OWASP/secret/dependency-CVE
  // findings live on the static AnalysisResult's payload. Pull them in too
  // so the exported report is consistent with what the Analysis Results,
  // Workspace, and Submission Comparison pages already show.
  const staticResult = await prisma.analysisResult.findFirst({ where: { analysisId, kind: "static" } });
  const security = (staticResult?.payload as { security?: unknown } | undefined)?.security ?? null;

  const reportId = randomUUID();
  const s3Key = `reports/${analysisId}/${reportId}.json`;
  const payload = JSON.stringify(
    {
      analysisId,
      reportId,
      score: score.score,
      breakdown: score.breakdown,
      metrics: metrics.map((m) => ({ name: m.name, value: m.value })),
      security,
      generatedAt: new Date().toISOString(),
    },
    null,
    2
  );

  await s3Client.send(
    new PutObjectCommand({
      Bucket: bucketName(),
      Key: s3Key,
      Body: payload,
      ContentType: "application/json",
    })
  );

  const report = await prisma.report.create({ data: { id: reportId, analysisId, s3Key } });

  return toDTO(report.id, report.analysisId, report.s3Key);
}

export async function getReport(analysisId: string): Promise<ReportDownloadDTO | null> {
  const report = await prisma.report.findFirst({
    where: { analysisId },
    orderBy: { id: "desc" },
  });
  if (!report) return null;

  const downloadUrl = await getSignedUrl(
    s3Client,
    new GetObjectCommand({ Bucket: bucketName(), Key: report.s3Key }),
    { expiresIn: DOWNLOAD_URL_TTL_SECONDS }
  );

  return { ...toDTO(report.id, report.analysisId, report.s3Key), downloadUrl };
}
