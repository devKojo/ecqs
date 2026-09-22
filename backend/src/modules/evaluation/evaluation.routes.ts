import { Router } from "express";
import { requireAuth } from "@modules/auth/auth.middleware";
import { createEvaluationHandler, getEvaluationHandler, getRepoAnalysisResultHandler } from "./evaluation.controller";

export const evaluationRouter = Router();

evaluationRouter.use(requireAuth);

evaluationRouter.post("/", createEvaluationHandler);
evaluationRouter.get("/:analysisId", getEvaluationHandler);
evaluationRouter.get("/:analysisId/result", getRepoAnalysisResultHandler);
