import { Router } from "express";
import { requireAuth } from "@modules/auth/auth.middleware";
import {
  deleteCurrentUserHandler,
  getCurrentUserHandler,
  getUserHandler,
  listUsersHandler,
  updateCurrentUserHandler,
} from "./users.controller";

export const usersRouter = Router();

usersRouter.get("/me", requireAuth, getCurrentUserHandler);
usersRouter.patch("/me", requireAuth, updateCurrentUserHandler);
usersRouter.delete("/me", requireAuth, deleteCurrentUserHandler);
usersRouter.get("/", listUsersHandler);
usersRouter.get("/:id", getUserHandler);
