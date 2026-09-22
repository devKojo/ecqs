import type { NextFunction, Request, Response } from "express";
import { isRepoAnalysisEnabled } from "@shared/feature-flags";
import { projectOwnerId, submissionOwnerId } from "@modules/projects/project-access";
import { createSubmissionSchema } from "./submissions.types";
import * as submissionsService from "./submissions.service";

export async function createSubmissionHandler(req: Request, res: Response, next: NextFunction) {
  try {
    // Only new-submission creation is gated - reading existing history/
    // results stays available even while Repo Analysis is disabled, since
    // that's non-destructive and doesn't consume worker/queue capacity.
    if (!isRepoAnalysisEnabled()) {
      res.status(503).json({ error: "Repo Analysis is currently disabled" });
      return;
    }
    const input = createSubmissionSchema.parse(req.body);
    if ((await projectOwnerId(input.projectId)) !== req.user!.sub) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const submission = await submissionsService.createSubmission(input);
    res.status(201).json(submission);
  } catch (err) {
    next(err);
  }
}

export async function getSubmissionHandler(req: Request, res: Response, next: NextFunction) {
  try {
    if ((await submissionOwnerId(req.params.id)) !== req.user!.sub) {
      res.status(404).json({ error: "Submission not found" });
      return;
    }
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
    if ((await projectOwnerId(projectId)) !== req.user!.sub) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const submissions = await submissionsService.listSubmissionsByProject(projectId);
    res.json(submissions);
  } catch (err) {
    next(err);
  }
}
