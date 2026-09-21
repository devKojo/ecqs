import { Router } from "express";
import { isRepoAnalysisEnabled } from "@shared/feature-flags";

export const configRouter = Router();

// Served from the backend (not baked into the frontend build) so toggling
// REPO_ANALYSIS_ENABLED takes effect for every connected client on next
// page load, without a frontend redeploy.
configRouter.get("/", (_req, res) => {
  res.json({ repoAnalysisEnabled: isRepoAnalysisEnabled() });
});
