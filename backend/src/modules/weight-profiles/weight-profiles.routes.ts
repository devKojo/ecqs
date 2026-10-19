import { Router } from "express";
import { requireAuth } from "@modules/auth/auth.middleware";
import {
  createWeightProfileHandler,
  deleteWeightProfileHandler,
  listWeightProfilesHandler,
  setDefaultWeightProfileHandler,
  updateWeightProfileHandler,
} from "./weight-profiles.controller";

export const weightProfilesRouter = Router();

weightProfilesRouter.use(requireAuth);

weightProfilesRouter.get("/", listWeightProfilesHandler);
weightProfilesRouter.post("/", createWeightProfileHandler);
weightProfilesRouter.patch("/:id", updateWeightProfileHandler);
weightProfilesRouter.put("/:id/default", setDefaultWeightProfileHandler);
weightProfilesRouter.delete("/:id", deleteWeightProfileHandler);
