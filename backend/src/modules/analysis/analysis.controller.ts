import type { NextFunction, Request, Response } from "express";
import { getAnalysisDetail } from "./analysis.service";

export async function getAnalysisHandler(req: Request, res: Response, next: NextFunction) {
  try {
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
