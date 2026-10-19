import { z } from "zod";

export const WORKSPACE_RUN_KINDS = ["static", "dynamic", "compare", "refactor"] as const;
export type WorkspaceRunKind = (typeof WORKSPACE_RUN_KINDS)[number];

export interface WorkspaceRunSource {
  filename: string;
  language: string;
  code: string;
}

export interface SaveWorkspaceRunInput {
  kind: WorkspaceRunKind;
  userId: string;
  sourceA: WorkspaceRunSource;
  sourceB?: WorkspaceRunSource | null;
  result: unknown;
}

export interface WorkspaceRunDTO {
  id: string;
  kind: WorkspaceRunKind;
  sourceA: WorkspaceRunSource;
  sourceB: WorkspaceRunSource | null;
  result: unknown;
  createdAt: string;
}

export interface WorkspaceRunSummaryDTO {
  id: string;
  kind: WorkspaceRunKind;
  sourceAFilename: string;
  sourceBFilename: string | null;
  createdAt: string;
  deletedAt: string | null;
}

export const listWorkspaceRunsQuerySchema = z.object({
  kind: z.enum(WORKSPACE_RUN_KINDS).optional(),
  // "true" lists the soft-deleted (recoverable) runs instead of the live ones.
  deleted: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  // How many runs to skip, for "load more" paging.
  offset: z.coerce.number().int().min(0).optional(),
});

export interface WorkspaceAnalyticsDTO {
  totalRuns: number;
  byKind: Record<WorkspaceRunKind, number>;
  // Runs that produced an ECQS score (static analyses; a comparison's two sides
  // are saved as their own static runs, so they're covered here too).
  scored: number;
  avgScore: number | null;
  bestScore: number | null;
  latestScore: number | null;
  previousScore: number | null;
  // Up to the 30 most recent scored runs, oldest first.
  trend: { id: string; createdAt: string; score: number }[];
  // Runs per UTC day for the last 14 days (today last), zero-filled.
  activity: { date: string; count: number }[];
}
