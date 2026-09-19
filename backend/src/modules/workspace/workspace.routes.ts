import { Router } from "express";
import {
  compareSnippetsHandler,
  dynamicAnalysisHandler,
  fetchSourceHandler,
  refactorSnippetHandler,
  staticAnalysisHandler,
} from "./workspace.controller";

export const workspaceRouter = Router();

workspaceRouter.post("/fetch-source", fetchSourceHandler);
workspaceRouter.post("/static-analysis", staticAnalysisHandler);
workspaceRouter.post("/dynamic-analysis", dynamicAnalysisHandler);
workspaceRouter.post("/refactor", refactorSnippetHandler);
workspaceRouter.post("/compare", compareSnippetsHandler);
