import { Router } from "express";
import { getAnalysisHandler, requestRefactorHandler } from "./analysis.controller";

export const analysisRouter = Router();

analysisRouter.get("/:id", getAnalysisHandler);
analysisRouter.post("/:id/refactor", requestRefactorHandler);
