import { Router } from "express";
import { createEvaluationHandler, getEvaluationHandler } from "./evaluation.controller";

export const evaluationRouter = Router();

evaluationRouter.post("/", createEvaluationHandler);
evaluationRouter.get("/:analysisId", getEvaluationHandler);
