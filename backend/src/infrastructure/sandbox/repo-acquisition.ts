import fs from "node:fs/promises";
import { acquireRepositoryInSandbox } from "./docker-sandbox";
import { workspaceDir, repoDir, commitShaFile, acquiredSentinelFile } from "./workspace-paths";

export interface AcquireOptions {
  analysisId: string;
  sourceUrl: string;
}

export interface AcquireResult {
  commitSha: string;
  workspaceDir: string;
}

export class RepositoryAcquisitionError extends Error {
  constructor(detail: string) {
    super(`Failed to acquire repository: ${detail}`);
  }
}

async function readCachedAcquisition(analysisId: string): Promise<string | null> {
  try {
    await fs.access(acquiredSentinelFile(analysisId));
    const commit = (await fs.readFile(commitShaFile(analysisId), "utf8")).trim();
    return commit || null;
  } catch {
    return null;
  }
}

// Idempotent: a BullMQ retry of the same analysisId re-enters this function.
// If a prior attempt already completed the clone (sentinel present), this
// short-circuits without touching the network or Docker at all. If a prior
// attempt crashed mid-clone (directory exists, sentinel doesn't), the
// partial directory is wiped and the clone redone rather than trusted.
export async function acquireRepository({ analysisId, sourceUrl }: AcquireOptions): Promise<AcquireResult> {
  const cached = await readCachedAcquisition(analysisId);
  if (cached) return { commitSha: cached, workspaceDir: workspaceDir(analysisId) };

  await fs.rm(workspaceDir(analysisId), { recursive: true, force: true });
  await fs.mkdir(repoDir(analysisId), { recursive: true });

  const result = await acquireRepositoryInSandbox(sourceUrl, workspaceDir(analysisId));
  if (result.exitCode !== 0 || result.output.includes("CLONE_FAILED")) {
    throw new RepositoryAcquisitionError(result.output);
  }

  const commitSha = (await fs.readFile(commitShaFile(analysisId), "utf8")).trim();
  if (!commitSha) throw new RepositoryAcquisitionError("commit SHA was not captured");

  return { commitSha, workspaceDir: workspaceDir(analysisId) };
}
