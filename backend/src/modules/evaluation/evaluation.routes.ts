import { Router } from "express";
import { createEvaluationHandler, getEvaluationHandler, getRepoAnalysisResultHandler } from "./evaluation.controller";

export const evaluationRouter = Router();

evaluationRouter.post("/", createEvaluationHandler);
evaluationRouter.get("/:analysisId", getEvaluationHandler);
evaluationRouter.get("/:analysisId/result", getRepoAnalysisResultHandler);
