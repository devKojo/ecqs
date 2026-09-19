import type { NextFunction, Request, Response } from "express";
import { createSubmissionSchema } from "./submissions.types";
import * as submissionsService from "./submissions.service";

export async function createSubmissionHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const input = createSubmissionSchema.parse(req.body);
    const submission = await submissionsService.createSubmission(input);
    res.status(201).json(submission);
  } catch (err) {
    next(err);
  }
}

export async function getSubmissionHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const submission = await submissionsService.getSubmission(req.params.id);
    if (!submission) {
      res.status(404).json({ error: "Submission not found" });
      return;
    }
    res.json(submission);
  } catch (err) {
    next(err);
  }
}

export async function listSubmissionsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const { projectId } = req.query;
    if (typeof projectId !== "string") {
      res.status(400).json({ error: "projectId query parameter is required" });
      return;
    }
    const submissions = await submissionsService.listSubmissionsByProject(projectId);
    res.json(submissions);
  } catch (err) {
    next(err);
  }
}
