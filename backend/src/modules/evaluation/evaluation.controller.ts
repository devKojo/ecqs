import type { NextFunction, Request, Response } from "express";
import { createEvaluationSchema } from "./evaluation.types";
import {
  AnalysisNotFoundError,
  AnalysisNotReadyError,
  NoMetricsError,
  evaluateAnalysis,
  getLatestScore,
} from "./evaluation.service";

export async function createEvaluationHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const input = createEvaluationSchema.parse(req.body);
    const result = await evaluateAnalysis(input);
    res.status(201).json(result);
  } catch (err) {
    if (err instanceof AnalysisNotFoundError) {
      res.status(404).json({ error: err.message });
      return;
    }
    if (err instanceof AnalysisNotReadyError) {
      res.status(409).json({ error: err.message });
      return;
    }
    if (err instanceof NoMetricsError) {
      res.status(422).json({ error: err.message });
      return;
    }
    next(err);
  }
}

export async function getEvaluationHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const result = await getLatestScore(req.params.analysisId);
    if (!result) {
      res.status(404).json({ error: "No evaluation found for this analysis" });
      return;
    }
    res.json(result);
  } catch (err) {
    next(err);
  }
}
