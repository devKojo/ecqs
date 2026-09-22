import type { NextFunction, Request, Response } from "express";
import { createProjectSchema, updateProjectSchema } from "./projects.types";
import * as projectsService from "./projects.service";

export async function createProjectHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const input = createProjectSchema.parse(req.body);
    const project = await projectsService.createProject(input, req.user!.sub);
    res.status(201).json(project);
  } catch (err) {
    next(err);
  }
}

export async function getProjectHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const project = await projectsService.getProject(req.params.id);
    // 404 for both "doesn't exist" and "exists but isn't yours" - a caller
    // should never be able to tell the two apart.
    if (!project || project.ownerId !== req.user!.sub) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    res.json(project);
  } catch (err) {
    next(err);
  }
}

export async function listProjectsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    // The authenticated user's own id, never a client-supplied query param -
    // otherwise any caller could pass a different user's id and see their
    // projects.
    const projects = await projectsService.listProjectsByOwner(req.user!.sub);
    res.json(projects);
  } catch (err) {
    next(err);
  }
}

export async function updateProjectHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const existing = await projectsService.getProject(req.params.id);
    if (!existing || existing.ownerId !== req.user!.sub) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const input = updateProjectSchema.parse(req.body);
    const project = await projectsService.updateProject(req.params.id, input);
    if (!project) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    res.json(project);
  } catch (err) {
    next(err);
  }
}

export async function deleteProjectHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const existing = await projectsService.getProject(req.params.id);
    if (!existing || existing.ownerId !== req.user!.sub) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    const deleted = await projectsService.deleteProject(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: "Project not found" });
      return;
    }
    res.status(204).send();
  } catch (err) {
    next(err);
  }
}
