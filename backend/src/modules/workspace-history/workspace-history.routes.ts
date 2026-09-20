import { Router } from "express";
import { getWorkspaceRunHandler, listWorkspaceRunsHandler } from "./workspace-history.controller";

export const workspaceHistoryRouter = Router();

workspaceHistoryRouter.get("/", listWorkspaceRunsHandler);
workspaceHistoryRouter.get("/:id", getWorkspaceRunHandler);
