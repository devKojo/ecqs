import type { Prisma } from "@prisma/client";
import { prisma } from "@infra/database/prisma";
import type { SaveWorkspaceRunInput, WorkspaceAnalyticsDTO, WorkspaceRunDTO, WorkspaceRunKind, WorkspaceRunSummaryDTO } from "./workspace-history.types";

function toDTO(row: {
  id: string;
  kind: string;
  sourceA: Prisma.JsonValue;
  sourceB: Prisma.JsonValue;
  result: Prisma.JsonValue;
  createdAt: Date;
}): WorkspaceRunDTO {
  return {
    id: row.id,
    kind: row.kind as WorkspaceRunKind,
    sourceA: row.sourceA as unknown as WorkspaceRunDTO["sourceA"],
    sourceB: row.sourceB as unknown as WorkspaceRunDTO["sourceB"],
    result: row.result,
    createdAt: row.createdAt.toISOString(),
  };
}

// Auto-saves every workspace (paste/upload snippet) action so it can be
// revisited from /workspace/history later - a static/dynamic/compare/
// refactor run is otherwise lost the moment the tab closes, unlike a full
// repo submission which already persists through Analysis/AnalysisResult.
// Best-effort: a save failure never blocks the caller from seeing its
// result, so callers should await this but swallow/log rejections.
export async function saveWorkspaceRun(input: SaveWorkspaceRunInput): Promise<{ id: string }> {
  const row = await prisma.workspaceRun.create({
    data: {
      kind: input.kind,
      userId: input.userId,
      sourceA: input.sourceA as unknown as Prisma.InputJsonValue,
      sourceB: (input.sourceB ?? null) as unknown as Prisma.InputJsonValue,
      result: input.result as Prisma.InputJsonValue,
    },
  });
  return { id: row.id };
}

export async function listWorkspaceRuns(options: {
  userId: string;
  kind?: WorkspaceRunKind;
  limit?: number;
  offset?: number;
  deleted?: boolean;
}): Promise<WorkspaceRunSummaryDTO[]> {
  const rows = await prisma.workspaceRun.findMany({
    where: {
      userId: options.userId,
      deletedAt: options.deleted ? { not: null } : null,
      ...(options.kind ? { kind: options.kind } : {}),
    },
    orderBy: options.deleted ? { deletedAt: "desc" } : { createdAt: "desc" },
    take: options.limit ?? 50,
    skip: options.offset ?? 0,
  });
  return rows.map((row) => {
    const sourceA = row.sourceA as unknown as { filename: string } | null;
    const sourceB = row.sourceB as unknown as { filename: string } | null;
    return {
      id: row.id,
      kind: row.kind as WorkspaceRunKind,
      sourceAFilename: sourceA?.filename ?? "unknown",
      sourceBFilename: sourceB?.filename ?? null,
      createdAt: row.createdAt.toISOString(),
      deletedAt: row.deletedAt?.toISOString() ?? null,
    };
  });
}

export async function getWorkspaceRun(id: string, userId: string): Promise<WorkspaceRunDTO | null> {
  const row = await prisma.workspaceRun.findUnique({ where: { id } });
  if (!row || row.userId !== userId) return null;
  return toDTO(row);
}

// Soft delete: the row is only hidden (deletedAt set), so it can be brought
// back with restoreWorkspaceRun until it's purged.
export async function deleteWorkspaceRun(id: string, userId: string): Promise<boolean> {
  const row = await prisma.workspaceRun.findUnique({ where: { id } });
  if (!row || row.userId !== userId) return false;
  await prisma.workspaceRun.update({ where: { id }, data: { deletedAt: row.deletedAt ?? new Date() } });
  return true;
}

export async function restoreWorkspaceRun(id: string, userId: string): Promise<boolean> {
  const row = await prisma.workspaceRun.findUnique({ where: { id } });
  if (!row || row.userId !== userId) return false;
  await prisma.workspaceRun.update({ where: { id }, data: { deletedAt: null } });
  return true;
}

// Permanent removal, only for runs already in the trash.
export async function purgeWorkspaceRun(id: string, userId: string): Promise<boolean> {
  const row = await prisma.workspaceRun.findUnique({ where: { id } });
  if (!row || row.userId !== userId || !row.deletedAt) return false;
  await prisma.workspaceRun.delete({ where: { id } });
  return true;
}

const TREND_POINTS = 30;
const ACTIVITY_DAYS = 14;

export interface RunScoreRow {
  id: string;
  kind: string;
  createdAt: Date;
  score: number | null;
}

// Pure aggregation over a user's runs (any order), so it can be tested without a database.
export function summarizeWorkspaceRuns(rows: RunScoreRow[], now: Date = new Date()): WorkspaceAnalyticsDTO {
  const byKind: WorkspaceAnalyticsDTO["byKind"] = { static: 0, dynamic: 0, compare: 0, refactor: 0 };
  for (const row of rows) {
    if (row.kind in byKind) byKind[row.kind as WorkspaceRunKind] += 1;
  }

  const scored = rows
    .filter((r): r is RunScoreRow & { score: number } => r.score !== null && Number.isFinite(r.score))
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const scores = scored.map((r) => r.score);

  const dayKey = (d: Date) => d.toISOString().slice(0, 10);
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(dayKey(row.createdAt), (counts.get(dayKey(row.createdAt)) ?? 0) + 1);
  const activity = Array.from({ length: ACTIVITY_DAYS }, (_, i) => {
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (ACTIVITY_DAYS - 1 - i)));
    const date = dayKey(day);
    return { date, count: counts.get(date) ?? 0 };
  });

  return {
    totalRuns: rows.length,
    byKind,
    scored: scores.length,
    avgScore: scores.length ? scores.reduce((sum, s) => sum + s, 0) / scores.length : null,
    bestScore: scores.length ? Math.max(...scores) : null,
    latestScore: scores.length ? scores[scores.length - 1]! : null,
    previousScore: scores.length > 1 ? scores[scores.length - 2]! : null,
    trend: scored.slice(-TREND_POINTS).map((r) => ({ id: r.id, createdAt: r.createdAt.toISOString(), score: r.score })),
    activity,
  };
}

// Only ids, kinds, dates and the score are read - never the (large) source/result
// JSON - so the dashboard can aggregate every run, not just the latest page of them.
export async function getWorkspaceAnalytics(userId: string): Promise<WorkspaceAnalyticsDTO> {
  const rows = await prisma.$queryRaw<RunScoreRow[]>`
    SELECT "id", "kind", "createdAt",
      CASE WHEN "kind" = 'static' AND jsonb_typeof("result"->'ecqs'->'score') = 'number'
        THEN ("result"->'ecqs'->>'score')::double precision END AS "score"
    FROM "WorkspaceRun"
    WHERE "userId" = ${userId} AND "deletedAt" IS NULL
    ORDER BY "createdAt" DESC
    LIMIT 2000`;
  return summarizeWorkspaceRuns(rows);
}
