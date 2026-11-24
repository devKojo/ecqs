import { prisma } from "@infra/database/prisma";
import { SandboxUnavailableError } from "@infra/sandbox/docker-sandbox";
import { CommitCaptureError, RepositoryAcquisitionError } from "@infra/sandbox/repo-acquisition";

export const FAILURE_RESULT_KIND = "failure";

export class NoAnalysableSourceError extends Error {
  constructor() {
    super("Repository has no sampleable source files");
  }
}

// Turns whatever stopped a pipeline stage into one sentence a user can act on. The raw error (git output, stack
// traces, provider messages) is logged by the caller and never shown.
export function friendlyFailureReason(err: unknown): string {
  if (err instanceof NoAnalysableSourceError) {
    return "We couldn't find any source files in a supported language to analyse in this repository.";
  }
  if (err instanceof SandboxUnavailableError) {
    return "The code sandbox is unavailable right now, so the repository couldn't be analysed. Please try again in a few minutes.";
  }
  if (err instanceof CommitCaptureError) {
    return "We downloaded the repository but couldn't record its version, so the analysis was stopped. Please try again in a moment.";
  }
  if (err instanceof RepositoryAcquisitionError) {
    return "We couldn't download this repository. Check that the URL is correct and that the repository is public, then try again.";
  }
  return "Something went wrong while analysing this repository. Please try again in a moment.";
}

// Ends an analysis as FAILED and records why, so the status page can explain it instead of just saying "failed".
export async function markAnalysisFailed(analysisId: string, err: unknown): Promise<void> {
  const reason = friendlyFailureReason(err);
  await prisma.analysisResult.create({ data: { analysisId, kind: FAILURE_RESULT_KIND, payload: { reason } } });
  await prisma.analysis.update({ where: { id: analysisId }, data: { status: "FAILED" } });
}
