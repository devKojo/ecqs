import { Router } from "express";
import { requireAuth } from "@modules/auth/auth.middleware";
import {
  compareSnippetsHandler,
  dynamicAnalysisHandler,
  fetchSourceHandler,
  refactorSnippetHandler,
  staticAnalysisHandler,
  supportedLanguagesHandler,
} from "./workspace.controller";
import { createUploadLimiter, readUploadHandler, uploadHandler, uploadMiddleware } from "./upload/upload.controller";

export const workspaceRouter = Router();

workspaceRouter.use(requireAuth);

workspaceRouter.get("/supported-languages", supportedLanguagesHandler);
workspaceRouter.post("/fetch-source", fetchSourceHandler);
// File/ZIP uploads are proxied through the API into S3 (rate limited, then parsed, then validated and stored).
workspaceRouter.post("/uploads", createUploadLimiter(), uploadMiddleware, uploadHandler);
workspaceRouter.post("/uploads/read", readUploadHandler);
workspaceRouter.post("/static-analysis", staticAnalysisHandler);
workspaceRouter.post("/dynamic-analysis", dynamicAnalysisHandler);
workspaceRouter.post("/refactor", refactorSnippetHandler);
workspaceRouter.post("/compare", compareSnippetsHandler);
