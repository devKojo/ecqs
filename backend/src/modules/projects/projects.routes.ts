import { Router } from "express";
import { requireAuth } from "@modules/auth/auth.middleware";
import {
  createProjectHandler,
  deleteProjectHandler,
  getProjectHandler,
  listProjectsHandler,
  updateProjectHandler,
} from "./projects.controller";

export const projectsRouter = Router();

projectsRouter.use(requireAuth);

projectsRouter.post("/", createProjectHandler);
projectsRouter.get("/", listProjectsHandler);
projectsRouter.get("/:id", getProjectHandler);
projectsRouter.patch("/:id", updateProjectHandler);
projectsRouter.delete("/:id", deleteProjectHandler);
