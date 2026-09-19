import { Router } from "express";
import { createReportHandler, getReportHandler } from "./reporting.controller";

export const reportingRouter = Router();

reportingRouter.post("/:analysisId", createReportHandler);
reportingRouter.get("/:analysisId", getReportHandler);
