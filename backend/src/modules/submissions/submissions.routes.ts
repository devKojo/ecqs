import { Router } from "express";
import { requireAuth } from "@modules/auth/auth.middleware";
import {
  createSubmissionHandler,
  getSubmissionHandler,
  listSubmissionsHandler,
} from "./submissions.controller";

export const submissionsRouter = Router();

submissionsRouter.use(requireAuth);

submissionsRouter.post("/", createSubmissionHandler);
submissionsRouter.get("/", listSubmissionsHandler);
submissionsRouter.get("/:id", getSubmissionHandler);
