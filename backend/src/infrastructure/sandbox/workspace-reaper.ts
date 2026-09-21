import fs from "node:fs/promises";
import { Queue, Worker } from "bullmq";
import { redisConnection } from "@infra/redis/connection";
import { prisma } from "@infra/database/prisma";
import { workspacesRoot } from "./workspace-paths";
import { releaseWorkspace } from "./workspace-cleanup";

// Catches orphaned workspace directories that the per-worker
// registerWorkspaceCleanupOnExhaustion listener can't - a hard process
// crash (OOM kill, host reboot) never fires BullMQ's 'failed' event.
const TERMINAL_STATUSES = ["ANALYSIS_COMPLETE", "COMPLETED", "FAILED"];
const STALE_AFTER_MS = 60 * 60 * 1000;

export interface WorkspaceEntry {
  analysisId: string;
  mtimeMs: number;
}

export interface AnalysisLookup {
  (analysisId: string): Promise<{ status: string } | null>;
}

// Pure decision logic, independent of Docker/filesystem/BullMQ so it's
// directly unit-testable: a workspace is stale if its Analysis row is gone,
// or terminal and older than the grace window.
export async function findStaleWorkspaces(
  entries: WorkspaceEntry[],
  lookup: AnalysisLookup,
  now = Date.now()
): Promise<string[]> {
  const stale: string[] = [];
  for (const entry of entries) {
    const analysis = await lookup(entry.analysisId);
    const age = now - entry.mtimeMs;
    if (!analysis) {
      stale.push(entry.analysisId);
    } else if (TERMINAL_STATUSES.includes(analysis.status) && age > STALE_AFTER_MS) {
      stale.push(entry.analysisId);
    }
  }
  return stale;
}

async function listWorkspaceEntries(): Promise<WorkspaceEntry[]> {
  const root = workspacesRoot();
  const names = await fs.readdir(root).catch(() => [] as string[]);
  const entries: WorkspaceEntry[] = [];
  for (const name of names) {
    const stat = await fs.stat(`${root}/${name}`).catch(() => null);
    if (stat?.isDirectory()) entries.push({ analysisId: name, mtimeMs: stat.mtimeMs });
  }
  return entries;
}

export async function runWorkspaceReaperSweep(): Promise<void> {
  const entries = await listWorkspaceEntries();
  const stale = await findStaleWorkspaces(entries, (analysisId) =>
    prisma.analysis.findUnique({ where: { id: analysisId }, select: { status: true } })
  );
  await Promise.all(stale.map((analysisId) => releaseWorkspace(analysisId)));
}

const REAPER_QUEUE_NAME = "ecqs-workspace-reaper";

export const workspaceReaperQueue = new Queue(REAPER_QUEUE_NAME, { connection: redisConnection });

export function startWorkspaceReaper(): Worker {
  void workspaceReaperQueue.add("sweep", {}, { repeat: { every: STALE_AFTER_MS }, jobId: "sweep" });
  return new Worker(REAPER_QUEUE_NAME, () => runWorkspaceReaperSweep(), { connection: redisConnection });
}
