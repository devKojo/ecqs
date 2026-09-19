import { Router } from "express";
import { getAnalysisHandler, listAnalysesHandler, requestRefactorHandler } from "./analysis.controller";

export const analysisRouter = Router();

analysisRouter.get("/", listAnalysesHandler);
analysisRouter.get("/:id", getAnalysisHandler);
analysisRouter.post("/:id/refactor", requestRefactorHandler);
