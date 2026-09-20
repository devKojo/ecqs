import { Router } from "express";
import {
  compareSnippetsHandler,
  dynamicAnalysisHandler,
  fetchSourceHandler,
  refactorSnippetHandler,
  staticAnalysisHandler,
  supportedLanguagesHandler,
} from "./workspace.controller";

export const workspaceRouter = Router();

workspaceRouter.get("/supported-languages", supportedLanguagesHandler);
workspaceRouter.post("/fetch-source", fetchSourceHandler);
workspaceRouter.post("/static-analysis", staticAnalysisHandler);
workspaceRouter.post("/dynamic-analysis", dynamicAnalysisHandler);
workspaceRouter.post("/refactor", refactorSnippetHandler);
workspaceRouter.post("/compare", compareSnippetsHandler);
