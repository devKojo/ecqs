import { Router } from "express";
import {
  createWeightProfileHandler,
  deleteWeightProfileHandler,
  listWeightProfilesHandler,
  updateWeightProfileHandler,
} from "./weight-profiles.controller";

export const weightProfilesRouter = Router();

weightProfilesRouter.get("/", listWeightProfilesHandler);
weightProfilesRouter.post("/", createWeightProfileHandler);
weightProfilesRouter.patch("/:id", updateWeightProfileHandler);
weightProfilesRouter.delete("/:id", deleteWeightProfileHandler);
