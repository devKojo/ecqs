import { z } from "zod";
import type { Trace } from "@modules/traceability/workspace-trace.types";

export const WORKSPACE_RUN_KINDS = ["static", "dynamic", "compare", "refactor"] as const;
export type WorkspaceRunKind = (typeof WORKSPACE_RUN_KINDS)[number];

export interface WorkspaceRunSource {
  filename: string;
  language: string;
  code: string;
}

export interface SaveWorkspaceRunInput {
  /** Optional caller-generated id (the controller creates it before analysis so it can be returned and logged). */
  id?: string;
  kind: WorkspaceRunKind;
  userId: string;
  sourceA: WorkspaceRunSource;
  sourceB?: WorkspaceRunSource | null;
  result: unknown;
  /** The Trace document built for the run (modules/traceability). Absent for runs that have none. */
  trace?: Trace | null;
}

export interface WorkspaceRunDTO {
  id: string;
  kind: WorkspaceRunKind;
  sourceA: WorkspaceRunSource;
  sourceB: WorkspaceRunSource | null;
  result: unknown;
  /** Null for runs created before tracing existed. */
  trace: Trace | null;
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

export const PAGE_SIZES = [10, 25, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 25;

export const listWorkspaceRunsPageQuerySchema = z.object({
  kind: z.enum(WORKSPACE_RUN_KINDS).optional(),
  deleted: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce
    .number()
    .int()
    .refine((n) => (PAGE_SIZES as readonly number[]).includes(n), { message: `Page size must be one of ${PAGE_SIZES.join(", ")}` })
    .default(DEFAULT_PAGE_SIZE),
});

export interface WorkspaceRunPageDTO {
  items: WorkspaceRunSummaryDTO[];
  /** Matching runs across all pages (after the kind / deleted filters). */
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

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
  // The runs behind those three scores, so the dashboard can link to them. Ties for best go to the
  // most recent run.
  bestRunId: string | null;
  latestRunId: string | null;
  previousRunId: string | null;
  // Up to the 30 most recent scored runs, oldest first.
  trend: { id: string; createdAt: string; score: number }[];
  // Runs per UTC day for the last 14 days (today last), zero-filled.
  activity: { date: string; count: number }[];
}
