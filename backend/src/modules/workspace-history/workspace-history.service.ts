import type { Prisma } from "@prisma/client";
import { prisma } from "@infra/database/prisma";
import type { Trace } from "@modules/traceability/workspace-trace.types";
import type {
  SaveWorkspaceRunInput,
  WorkspaceAnalyticsDTO,
  WorkspaceRunDTO,
  WorkspaceRunKind,
  WorkspaceRunPageDTO,
  WorkspaceRunSummaryDTO,
} from "./workspace-history.types";

function toDTO(row: {
  id: string;
  kind: string;
  sourceA: Prisma.JsonValue;
  sourceB: Prisma.JsonValue;
  result: Prisma.JsonValue;
  trace: Prisma.JsonValue;
  createdAt: Date;
}): WorkspaceRunDTO {
  return {
    id: row.id,
    kind: row.kind as WorkspaceRunKind,
    sourceA: row.sourceA as unknown as WorkspaceRunDTO["sourceA"],
    sourceB: row.sourceB as unknown as WorkspaceRunDTO["sourceB"],
    result: row.result,
    trace: (row.trace as unknown as Trace | null) ?? null,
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
  const ecqs = (input.result as { ecqs?: { score?: unknown; audit?: { metricVersion?: unknown } } } | null)?.ecqs;
  const row = await prisma.workspaceRun.create({
    data: {
      // The controller may generate the id up front so logs and the response can carry it before the insert.
      ...(input.id ? { id: input.id } : {}),
      kind: input.kind,
      // Denormalised from result.ecqs so analytics need not parse the (large) result JSON.
      score: input.kind === "static" && typeof ecqs?.score === "number" && Number.isFinite(ecqs.score) ? ecqs.score : null,
      metricVersion: typeof ecqs?.audit?.metricVersion === "string" ? ecqs.audit.metricVersion : null,
      userId: input.userId,
      sourceA: input.sourceA as unknown as Prisma.InputJsonValue,
      sourceB: (input.sourceB ?? null) as unknown as Prisma.InputJsonValue,
      result: input.result as Prisma.InputJsonValue,
      ...(input.trace ? { trace: input.trace as unknown as Prisma.InputJsonValue, traceRootHash: input.trace.rootHash } : {}),
    },
  });
  return { id: row.id };
}

interface ListFilter {
  userId: string;
  kind?: WorkspaceRunKind;
  deleted?: boolean;
}

function listWhere(options: ListFilter): Prisma.WorkspaceRunWhereInput {
  return {
    userId: options.userId,
    deletedAt: options.deleted ? { not: null } : null,
    ...(options.kind ? { kind: options.kind } : {}),
  };
}

function listOrder(options: ListFilter): Prisma.WorkspaceRunOrderByWithRelationInput[] {
  // The id tie-breaker keeps paging stable when several runs share a timestamp.
  return options.deleted ? [{ deletedAt: "desc" }, { id: "asc" }] : [{ createdAt: "desc" }, { id: "asc" }];
}

function toSummary(row: { id: string; kind: string; sourceA: Prisma.JsonValue; sourceB: Prisma.JsonValue; createdAt: Date; deletedAt: Date | null }): WorkspaceRunSummaryDTO {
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
}

export async function listWorkspaceRuns(options: ListFilter & { limit?: number; offset?: number }): Promise<WorkspaceRunSummaryDTO[]> {
  const rows = await prisma.workspaceRun.findMany({
    where: listWhere(options),
    orderBy: listOrder(options),
    take: options.limit ?? 50,
    skip: options.offset ?? 0,
  });
  return rows.map(toSummary);
}

// One page of runs plus the total across all pages, so the UI can show "Showing 26-50 of 137" and
// numbered pages. Page and total are read in one transaction so they agree with each other.
export async function listWorkspaceRunsPage(options: ListFilter & { page: number; pageSize: number }): Promise<WorkspaceRunPageDTO> {
  const where = listWhere(options);
  const [total, rows] = await prisma.$transaction([
    prisma.workspaceRun.count({ where }),
    prisma.workspaceRun.findMany({ where, orderBy: listOrder(options), take: options.pageSize, skip: (options.page - 1) * options.pageSize }),
  ]);
  return {
    items: rows.map(toSummary),
    total,
    page: options.page,
    pageSize: options.pageSize,
    totalPages: Math.max(1, Math.ceil(total / options.pageSize)),
  };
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
    // `scored` is oldest-first, so the last run holding the top score is the most recent one.
    bestRunId: scores.length ? [...scored].reverse().find((r) => r.score === Math.max(...scores))!.id : null,
    latestRunId: scored.length ? scored[scored.length - 1]!.id : null,
    previousRunId: scored.length > 1 ? scored[scored.length - 2]!.id : null,
    trend: scored.slice(-TREND_POINTS).map((r) => ({ id: r.id, createdAt: r.createdAt.toISOString(), score: r.score })),
    activity,
  };
}

// Only ids, kinds, dates and the score are read - never the (large) source/result
// JSON - so the dashboard can aggregate every run, not just the latest page of them.
export async function getWorkspaceAnalytics(userId: string): Promise<WorkspaceAnalyticsDTO> {
  const rows = await prisma.$queryRaw<RunScoreRow[]>`
    SELECT "id", "kind", "createdAt",
      CASE WHEN "kind" <> 'static' THEN NULL
        ELSE COALESCE("score",
          CASE WHEN jsonb_typeof("result"->'ecqs'->'score') = 'number' THEN ("result"->'ecqs'->>'score')::double precision END)
      END AS "score"
    FROM "WorkspaceRun"
    WHERE "userId" = ${userId} AND "deletedAt" IS NULL
    ORDER BY "createdAt" DESC
    LIMIT 2000`;
  return summarizeWorkspaceRuns(rows);
}
