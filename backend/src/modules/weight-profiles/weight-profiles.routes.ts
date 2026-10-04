import { Router } from "express";
import {
  createWeightProfileHandler,
  deleteWeightProfileHandler,
  listWeightProfilesHandler,
  setDefaultWeightProfileHandler,
  updateWeightProfileHandler,
} from "./weight-profiles.controller";

export const weightProfilesRouter = Router();

weightProfilesRouter.get("/", listWeightProfilesHandler);
weightProfilesRouter.post("/", createWeightProfileHandler);
weightProfilesRouter.patch("/:id", updateWeightProfileHandler);
weightProfilesRouter.put("/:id/default", setDefaultWeightProfileHandler);
weightProfilesRouter.delete("/:id", deleteWeightProfileHandler);
