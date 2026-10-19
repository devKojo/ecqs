import type { NextFunction, Request, Response } from "express";
import { analysisOwnerId } from "@modules/projects/project-access";
import {
  AnalysisNotFoundError,
  AnalysisNotReadyError,
  ScoreNotFoundError,
  generateReport,
  getReport,
} from "./reporting.service";

export async function createReportHandler(req: Request, res: Response, next: NextFunction) {
  try {
    if ((await analysisOwnerId(req.params.analysisId)) !== req.user!.sub) {
      res.status(404).json({ error: "Analysis not found" });
      return;
    }
    const report = await generateReport(req.params.analysisId);
    res.status(201).json(report);
  } catch (err) {
    if (err instanceof AnalysisNotFoundError) {
      res.status(404).json({ error: err.message });
      return;
    }
    if (err instanceof AnalysisNotReadyError) {
      res.status(409).json({ error: err.message });
      return;
    }
    if (err instanceof ScoreNotFoundError) {
      res.status(422).json({ error: err.message });
      return;
    }
    next(err);
  }
}

export async function getReportHandler(req: Request, res: Response, next: NextFunction) {
  try {
    if ((await analysisOwnerId(req.params.analysisId)) !== req.user!.sub) {
      res.status(404).json({ error: "No report found for this analysis" });
      return;
    }
    const report = await getReport(req.params.analysisId);
    if (!report) {
      res.status(404).json({ error: "No report found for this analysis" });
      return;
    }
    res.json(report);
  } catch (err) {
    next(err);
  }
}
