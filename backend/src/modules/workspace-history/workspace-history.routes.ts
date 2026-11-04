import { Router } from "express";
import { requireAuth } from "@modules/auth/auth.middleware";
import {
  deleteWorkspaceRunHandler,
  getWorkspaceAnalyticsHandler,
  exportWorkspaceRunTraceHandler,
  getWorkspaceRunHandler,
  getWorkspaceRunTraceHandler,
  listWorkspaceRunsHandler,
  listWorkspaceRunsPageHandler,
  purgeWorkspaceRunHandler,
  restoreWorkspaceRunHandler,
  verifyWorkspaceRunTraceHandler,
} from "./workspace-history.controller";

export const workspaceHistoryRouter = Router();

workspaceHistoryRouter.use(requireAuth);

workspaceHistoryRouter.get("/", listWorkspaceRunsHandler);
// Paged list with a total count. Must be registered before "/:id", like "analytics" below.
workspaceHistoryRouter.get("/page", listWorkspaceRunsPageHandler);
// Must be registered before "/:id", or "analytics" would be treated as a run id.
workspaceHistoryRouter.get("/analytics", getWorkspaceAnalyticsHandler);
workspaceHistoryRouter.get("/:id", getWorkspaceRunHandler);
workspaceHistoryRouter.get("/:id/trace", getWorkspaceRunTraceHandler);
workspaceHistoryRouter.post("/:id/trace/verify", verifyWorkspaceRunTraceHandler);
workspaceHistoryRouter.get("/:id/trace/export", exportWorkspaceRunTraceHandler);
workspaceHistoryRouter.delete("/:id", deleteWorkspaceRunHandler);
workspaceHistoryRouter.post("/:id/restore", restoreWorkspaceRunHandler);
workspaceHistoryRouter.delete("/:id/permanent", purgeWorkspaceRunHandler);
