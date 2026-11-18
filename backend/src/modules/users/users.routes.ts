import { Router } from "express";
import { requireAuth } from "@modules/auth/auth.middleware";
import {
  deleteCurrentUserHandler,
  getCurrentUserHandler,
  updateCurrentUserHandler,
} from "./users.controller";

// Every route is scoped to the signed-in user. There is deliberately no directory/listing endpoint:
// exposing other accounts (even just their emails) is a privacy leak.
export const usersRouter = Router();
usersRouter.use(requireAuth);

usersRouter.get("/me", getCurrentUserHandler);
usersRouter.patch("/me", updateCurrentUserHandler);
usersRouter.delete("/me", deleteCurrentUserHandler);
