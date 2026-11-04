import type { NextFunction, Request, Response } from "express";
import {
  deleteWorkspaceRun,
  getWorkspaceAnalytics,
  getWorkspaceRun,
  listWorkspaceRuns,
  listWorkspaceRunsPage,
  purgeWorkspaceRun,
  restoreWorkspaceRun,
} from "./workspace-history.service";
import { buildProof, ExportRefusedError, getRunTrace, verifyRunTrace } from "@modules/traceability/trace.service";
import { listWorkspaceRunsPageQuerySchema, listWorkspaceRunsQuerySchema } from "./workspace-history.types";

export async function listWorkspaceRunsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const query = listWorkspaceRunsQuerySchema.parse(req.query);
    res.json(await listWorkspaceRuns({ ...query, userId: req.user!.sub }));
  } catch (err) {
    next(err);
  }
}

export async function listWorkspaceRunsPageHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const query = listWorkspaceRunsPageQuerySchema.parse(req.query);
    res.json(await listWorkspaceRunsPage({ ...query, userId: req.user!.sub }));
  } catch (err) {
    next(err);
  }
}

export async function getWorkspaceAnalyticsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await getWorkspaceAnalytics(req.user!.sub));
  } catch (err) {
    next(err);
  }
}

export async function getWorkspaceRunHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const run = await getWorkspaceRun(req.params.id!, req.user!.sub);
    if (!run) {
      res.status(404).json({ error: "Workspace run not found" });
      return;
    }
    res.json(run);
  } catch (err) {
    next(err);
  }
}

// The stored Trace of a run. 404 covers both "no such run" and "created before tracing", with a different message.
export async function getWorkspaceRunTraceHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const run = await getWorkspaceRun(req.params.id!, req.user!.sub);
    if (!run) {
      res.status(404).json({ error: "Workspace run not found" });
      return;
    }
    if (!run.trace) {
      res.status(404).json({ error: "This run was created before tracing, so it has no trace", code: "NoTrace" });
      return;
    }
    res.json(run.trace);
  } catch (err) {
    next(err);
  }
}

export async function verifyWorkspaceRunTraceHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await verifyRunTrace(req.params.id!, req.user!.sub);
    if (!result) {
      res.status(404).json({ error: "No trace found for this run", code: "NoTrace" });
      return;
    }
    res.json(result);
  } catch (err) {
    next(err);
  }
}

export async function exportWorkspaceRunTraceHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const trace = await getRunTrace(req.params.id!, req.user!.sub);
    if (!trace) {
      res.status(404).json({ error: "No trace found for this run", code: "NoTrace" });
      return;
    }
    const proof = buildProof(trace);
    res.setHeader("Content-Disposition", `attachment; filename="ecqs-trace-${trace.prompt.split(" ")[1] ?? trace.traceId}-${trace.rootHash.slice(7, 11)}.json"`);
    res.json(proof);
  } catch (err) {
    if (err instanceof ExportRefusedError) {
      res.status(409).json({ error: err.message, code: "ExportRefused" });
      return;
    }
    next(err);
  }
}

export async function restoreWorkspaceRunHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const restored = await restoreWorkspaceRun(req.params.id!, req.user!.sub);
    if (!restored) {
      res.status(404).json({ error: "Workspace run not found" });
      return;
    }
    res.status(204).send();
  } catch (err) {
    next(err);
  }
}

export async function purgeWorkspaceRunHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const purged = await purgeWorkspaceRun(req.params.id!, req.user!.sub);
    if (!purged) {
      res.status(404).json({ error: "Deleted workspace run not found" });
      return;
    }
    res.status(204).send();
  } catch (err) {
    next(err);
  }
}

export async function deleteWorkspaceRunHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const deleted = await deleteWorkspaceRun(req.params.id!, req.user!.sub);
    if (!deleted) {
      res.status(404).json({ error: "Workspace run not found" });
      return;
    }
    res.status(204).send();
  } catch (err) {
    next(err);
  }
}
