import os from "node:os";
import path from "node:path";

// Root directory that holds one bind-mounted workspace per in-flight
// analysis (<root>/<analysisId>/repo). Overridable so a deployment can
// point it at a disk with more room than the default OS temp dir.
export function workspacesRoot(): string {
  return process.env.REPO_WORKSPACES_ROOT || path.join(os.tmpdir(), "ecqs-repo-workspaces");
}

export function workspaceDir(analysisId: string): string {
  return path.join(workspacesRoot(), analysisId);
}

export function repoDir(analysisId: string): string {
  return path.join(workspaceDir(analysisId), "repo");
}

export function metaDir(analysisId: string): string {
  return path.join(repoDir(analysisId), ".ecqs-meta");
}

export function commitShaFile(analysisId: string): string {
  return path.join(metaDir(analysisId), "commit");
}

export function acquiredSentinelFile(analysisId: string): string {
  return path.join(metaDir(analysisId), "acquired");
}
