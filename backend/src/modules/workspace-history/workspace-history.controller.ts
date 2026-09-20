import type { NextFunction, Request, Response } from "express";
import { getWorkspaceRun, listWorkspaceRuns } from "./workspace-history.service";
import { listWorkspaceRunsQuerySchema } from "./workspace-history.types";

export async function listWorkspaceRunsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const query = listWorkspaceRunsQuerySchema.parse(req.query);
    res.json(await listWorkspaceRuns(query));
  } catch (err) {
    next(err);
  }
}

export async function getWorkspaceRunHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const run = await getWorkspaceRun(req.params.id!);
    if (!run) {
      res.status(404).json({ error: "Workspace run not found" });
      return;
    }
    res.json(run);
  } catch (err) {
    next(err);
  }
}
