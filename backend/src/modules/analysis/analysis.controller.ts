import type { NextFunction, Request, Response } from "express";
import { analysisOwnerId } from "@modules/projects/project-access";
import { requestRefactorSchema } from "./analysis.types";
import {
  AnalysisNotFoundError,
  AnalysisNotReadyError,
  SourceUnavailableError,
  generateAllRefactorSuggestions,
  generateRefactorSuggestion,
  getAnalysisDetail,
  listAnalyses,
} from "./analysis.service";

export async function listAnalysesHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const analyses = await listAnalyses(req.user!.sub);
    res.json(analyses);
  } catch (err) {
    next(err);
  }
}

export async function getAnalysisHandler(req: Request, res: Response, next: NextFunction) {
  try {
    if ((await analysisOwnerId(req.params.id)) !== req.user!.sub) {
      res.status(404).json({ error: "Analysis not found" });
      return;
    }
    const analysis = await getAnalysisDetail(req.params.id);
    if (!analysis) {
      res.status(404).json({ error: "Analysis not found" });
      return;
    }
    res.json(analysis);
  } catch (err) {
    next(err);
  }
}

export async function requestRefactorHandler(req: Request, res: Response, next: NextFunction) {
  try {
    if ((await analysisOwnerId(req.params.id)) !== req.user!.sub) {
      res.status(404).json({ error: "Analysis not found" });
      return;
    }
    const input = requestRefactorSchema.parse(req.body);
    const result = await generateRefactorSuggestion(req.params.id, input.concern);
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
    if (err instanceof SourceUnavailableError) {
      res.status(422).json({ error: err.message });
      return;
    }
    next(err);
  }
}

export async function requestAllRefactorsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    if ((await analysisOwnerId(req.params.id)) !== req.user!.sub) {
      res.status(404).json({ error: "Analysis not found" });
      return;
    }
    const suggestions = await generateAllRefactorSuggestions(req.params.id);
    res.status(201).json({ suggestions });
  } catch (err) {
    if (err instanceof AnalysisNotFoundError) {
      res.status(404).json({ error: err.message });
      return;
    }
    if (err instanceof AnalysisNotReadyError) {
      res.status(409).json({ error: err.message });
      return;
    }
    if (err instanceof SourceUnavailableError) {
      res.status(422).json({ error: err.message });
      return;
    }
    next(err);
  }
}
