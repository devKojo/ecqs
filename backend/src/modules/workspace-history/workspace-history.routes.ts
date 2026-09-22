import { Router } from "express";
import { requireAuth } from "@modules/auth/auth.middleware";
import { deleteWorkspaceRunHandler, getWorkspaceRunHandler, listWorkspaceRunsHandler } from "./workspace-history.controller";

export const workspaceHistoryRouter = Router();

workspaceHistoryRouter.use(requireAuth);

workspaceHistoryRouter.get("/", listWorkspaceRunsHandler);
workspaceHistoryRouter.get("/:id", getWorkspaceRunHandler);
workspaceHistoryRouter.delete("/:id", deleteWorkspaceRunHandler);
