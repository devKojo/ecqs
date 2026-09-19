import type { Analysis, Submission } from "@prisma/client";
import { prisma } from "@infra/database/prisma";
import { staticAnalysisQueue } from "@queues/static.queue";
import type { CreateSubmissionInput, SubmissionDTO } from "./submissions.types";

function toDTO(submission: Submission, analysis: Analysis | null): SubmissionDTO {
  return {
    id: submission.id,
    projectId: submission.projectId,
    sourceUrl: submission.sourceUrl,
    createdAt: submission.createdAt,
    analysisId: analysis?.id ?? null,
    status: analysis?.status ?? null,
  };
}

export async function createSubmission(input: CreateSubmissionInput): Promise<SubmissionDTO> {
  const submission = await prisma.submission.create({
    data: { projectId: input.projectId, sourceUrl: input.sourceUrl },
  });

  const analysis = await prisma.analysis.create({
    data: { submissionId: submission.id, status: "QUEUED" },
  });

  await staticAnalysisQueue.add(
    "analyze",
    { submissionId: submission.id, analysisId: analysis.id },
    { jobId: analysis.id }
  );

  return toDTO(submission, analysis);
}

export async function getSubmission(id: string): Promise<SubmissionDTO | null> {
  const submission = await prisma.submission.findUnique({ where: { id } });
  if (!submission) return null;

  const analysis = await prisma.analysis.findFirst({
    where: { submissionId: id },
    orderBy: { createdAt: "desc" },
  });

  return toDTO(submission, analysis);
}

export async function listSubmissionsByProject(projectId: string): Promise<SubmissionDTO[]> {
  const submissions = await prisma.submission.findMany({
    where: { projectId },
    orderBy: { createdAt: "desc" },
  });
  if (submissions.length === 0) return [];

  const analyses = await prisma.analysis.findMany({
    where: { submissionId: { in: submissions.map((s) => s.id) } },
    orderBy: { createdAt: "desc" },
  });
  const latestAnalysisBySubmission = new Map<string, Analysis>();
  for (const analysis of analyses) {
    if (!latestAnalysisBySubmission.has(analysis.submissionId)) {
      latestAnalysisBySubmission.set(analysis.submissionId, analysis);
    }
  }

  return submissions.map((s) => toDTO(s, latestAnalysisBySubmission.get(s.id) ?? null));
}
