import { Router } from "express";
import { requireAuth } from "@modules/auth/auth.middleware";
import { getAnalysisHandler, listAnalysesHandler, requestAllRefactorsHandler, requestRefactorHandler } from "./analysis.controller";

export const analysisRouter = Router();

analysisRouter.use(requireAuth);

analysisRouter.get("/", listAnalysesHandler);
analysisRouter.get("/:id", getAnalysisHandler);
analysisRouter.post("/:id/refactor", requestRefactorHandler);
analysisRouter.post("/:id/refactor-all", requestAllRefactorsHandler);
