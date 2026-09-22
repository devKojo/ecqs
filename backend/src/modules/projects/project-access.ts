import { prisma } from "@infra/database/prisma";

// Walks Project -> Submission -> Analysis so every module downstream of a
// Project can check "does this authenticated user own the thing at the
// root of this chain" with one call, instead of duplicating the join.
// Returns null (not a thrown error) when the resource doesn't exist OR
// isn't owned by anyone resolvable - callers should treat null the same
// as "not owned by this user" and respond 404 either way, so a caller can
// never distinguish "doesn't exist" from "exists but isn't yours".

export async function projectOwnerId(projectId: string): Promise<string | null> {
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { ownerId: true } });
  return project?.ownerId ?? null;
}

export async function submissionOwnerId(submissionId: string): Promise<string | null> {
  const submission = await prisma.submission.findUnique({ where: { id: submissionId }, select: { projectId: true } });
  if (!submission) return null;
  return projectOwnerId(submission.projectId);
}

export async function analysisOwnerId(analysisId: string): Promise<string | null> {
  const analysis = await prisma.analysis.findUnique({ where: { id: analysisId }, select: { submissionId: true } });
  if (!analysis) return null;
  return submissionOwnerId(analysis.submissionId);
}
