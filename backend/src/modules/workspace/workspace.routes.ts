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
import { inspectUploadHandler, presignUploadHandler, readUploadHandler } from "./upload/upload.controller";

export const workspaceRouter = Router();

workspaceRouter.use(requireAuth);

workspaceRouter.get("/supported-languages", supportedLanguagesHandler);
workspaceRouter.post("/fetch-source", fetchSourceHandler);
// File/ZIP uploads go browser -> S3 directly (presigned PUT); these then open the uploaded object.
workspaceRouter.post("/uploads/presign", presignUploadHandler);
workspaceRouter.post("/uploads/inspect", inspectUploadHandler);
workspaceRouter.post("/uploads/read", readUploadHandler);
workspaceRouter.post("/static-analysis", staticAnalysisHandler);
workspaceRouter.post("/dynamic-analysis", dynamicAnalysisHandler);
workspaceRouter.post("/refactor", refactorSnippetHandler);
workspaceRouter.post("/compare", compareSnippetsHandler);
