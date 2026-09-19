import { Router } from "express";
import { getAnalysisHandler } from "./analysis.controller";

export const analysisRouter = Router();

analysisRouter.get("/:id", getAnalysisHandler);
