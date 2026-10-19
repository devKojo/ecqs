import { Router } from "express";
import { requireAuth } from "@modules/auth/auth.middleware";
import { createReportHandler, getReportHandler } from "./reporting.controller";

export const reportingRouter = Router();

reportingRouter.use(requireAuth);

reportingRouter.post("/:analysisId", createReportHandler);
reportingRouter.get("/:analysisId", getReportHandler);
