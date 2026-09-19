import type { NextFunction, Request, Response } from "express";
import { createProjectSchema, updateProjectSchema } from "./projects.types";
import * as projectsService from "./projects.service";

export async function createProjectHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const input = createProjectSchema.parse(req.body);
    const project = await projectsService.createProject(input);
    res.status(201).json(project);
  } catch (err) {
    next(err);
  }
}

export async function getProjectHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const project = await projectsService.getProject(req.params.id);
    if (!project) {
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
    const { ownerId } = req.query;
    if (typeof ownerId !== "string") {
      res.status(400).json({ error: "ownerId query parameter is required" });
      return;
    }
    const projects = await projectsService.listProjectsByOwner(ownerId);
    res.json(projects);
  } catch (err) {
    next(err);
  }
}

export async function updateProjectHandler(req: Request, res: Response, next: NextFunction) {
  try {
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
