import { Router } from "express";
import { requireAuth } from "@modules/auth/auth.middleware";
import {
  deleteWorkspaceRunHandler,
  getWorkspaceRunHandler,
  listWorkspaceRunsHandler,
  purgeWorkspaceRunHandler,
  restoreWorkspaceRunHandler,
} from "./workspace-history.controller";

export const workspaceHistoryRouter = Router();

workspaceHistoryRouter.use(requireAuth);

workspaceHistoryRouter.get("/", listWorkspaceRunsHandler);
workspaceHistoryRouter.get("/:id", getWorkspaceRunHandler);
workspaceHistoryRouter.delete("/:id", deleteWorkspaceRunHandler);
workspaceHistoryRouter.post("/:id/restore", restoreWorkspaceRunHandler);
workspaceHistoryRouter.delete("/:id/permanent", purgeWorkspaceRunHandler);
