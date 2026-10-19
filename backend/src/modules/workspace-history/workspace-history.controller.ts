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
