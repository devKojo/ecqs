import type { Prisma } from "@prisma/client";
import { prisma } from "@infra/database/prisma";
import type { SaveWorkspaceRunInput, WorkspaceRunDTO, WorkspaceRunKind, WorkspaceRunSummaryDTO } from "./workspace-history.types";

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

export async function listWorkspaceRuns(options: { userId: string; kind?: WorkspaceRunKind; limit?: number }): Promise<WorkspaceRunSummaryDTO[]> {
  const rows = await prisma.workspaceRun.findMany({
    where: { userId: options.userId, ...(options.kind ? { kind: options.kind } : {}) },
    orderBy: { createdAt: "desc" },
    take: options.limit ?? 50,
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
    };
  });
}

export async function getWorkspaceRun(id: string, userId: string): Promise<WorkspaceRunDTO | null> {
  const row = await prisma.workspaceRun.findUnique({ where: { id } });
  if (!row || row.userId !== userId) return null;
  return toDTO(row);
}

export async function deleteWorkspaceRun(id: string, userId: string): Promise<boolean> {
  const row = await prisma.workspaceRun.findUnique({ where: { id } });
  if (!row || row.userId !== userId) return false;
  await prisma.workspaceRun.delete({ where: { id } });
  return true;
}
