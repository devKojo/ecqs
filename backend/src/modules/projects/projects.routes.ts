import { Router } from "express";
import {
  createProjectHandler,
  deleteProjectHandler,
  getProjectHandler,
  listProjectsHandler,
  updateProjectHandler,
} from "./projects.controller";

export const projectsRouter = Router();

projectsRouter.post("/", createProjectHandler);
projectsRouter.get("/", listProjectsHandler);
projectsRouter.get("/:id", getProjectHandler);
projectsRouter.patch("/:id", updateProjectHandler);
projectsRouter.delete("/:id", deleteProjectHandler);
