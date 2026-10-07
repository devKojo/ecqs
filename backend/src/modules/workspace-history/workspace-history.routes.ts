import { Router } from "express";
import { requireAuth } from "@modules/auth/auth.middleware";
import {
  deleteWorkspaceRunHandler,
  getWorkspaceAnalyticsHandler,
  getWorkspaceRunHandler,
  listWorkspaceRunsHandler,
  purgeWorkspaceRunHandler,
  restoreWorkspaceRunHandler,
} from "./workspace-history.controller";

export const workspaceHistoryRouter = Router();

workspaceHistoryRouter.use(requireAuth);

workspaceHistoryRouter.get("/", listWorkspaceRunsHandler);
// Must be registered before "/:id", or "analytics" would be treated as a run id.
workspaceHistoryRouter.get("/analytics", getWorkspaceAnalyticsHandler);
workspaceHistoryRouter.get("/:id", getWorkspaceRunHandler);
workspaceHistoryRouter.delete("/:id", deleteWorkspaceRunHandler);
workspaceHistoryRouter.post("/:id/restore", restoreWorkspaceRunHandler);
workspaceHistoryRouter.delete("/:id/permanent", purgeWorkspaceRunHandler);
