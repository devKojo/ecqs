import type { NextFunction, Request, Response } from "express";
import { analysisOwnerId } from "@modules/projects/project-access";
import { createEvaluationSchema } from "./evaluation.types";
import {
  AnalysisNotFoundError,
  AnalysisNotReadyError,
  NoMetricsError,
  evaluateAnalysis,
  getLatestScore,
  getRepoAnalysisResult,
} from "./evaluation.service";

export async function createEvaluationHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const input = createEvaluationSchema.parse(req.body);
    if ((await analysisOwnerId(input.analysisId)) !== req.user!.sub) {
      res.status(404).json({ error: "Analysis not found" });
      return;
    }
    const result = await evaluateAnalysis(input, req.user!.sub);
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
    if ((await analysisOwnerId(req.params.analysisId)) !== req.user!.sub) {
      res.status(404).json({ error: "No evaluation found for this analysis" });
      return;
    }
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

// Recommended result format (spec §24): the ECQS score alongside file/LOC
// coverage, sampling method, and dynamic/AI status - so the score is never
// presented without the context of how representative it is.
export async function getRepoAnalysisResultHandler(req: Request, res: Response, next: NextFunction) {
  try {
    if ((await analysisOwnerId(req.params.analysisId!)) !== req.user!.sub) {
      res.status(404).json({ error: "Analysis not found" });
      return;
    }
    const result = await getRepoAnalysisResult(req.params.analysisId!);
    if (!result) {
      res.status(404).json({ error: "Analysis not found" });
      return;
    }
    res.json(result);
  } catch (err) {
    next(err);
  }
}
