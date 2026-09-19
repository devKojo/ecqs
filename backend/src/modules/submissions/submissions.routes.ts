import { Router } from "express";
import {
  createSubmissionHandler,
  getSubmissionHandler,
  listSubmissionsHandler,
} from "./submissions.controller";

export const submissionsRouter = Router();

submissionsRouter.post("/", createSubmissionHandler);
submissionsRouter.get("/", listSubmissionsHandler);
submissionsRouter.get("/:id", getSubmissionHandler);
