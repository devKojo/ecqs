import type { NextFunction, Request, Response } from "express";
import { updateUserSchema } from "./users.types";
import { EmailInUseError, deleteUser, getUser, listUsers, updateUser } from "./users.service";

export async function getCurrentUserHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const user = await getUser(req.user!.sub);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    res.json(user);
  } catch (err) {
    next(err);
  }
}

export async function getUserHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const user = await getUser(req.params.id);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    res.json(user);
  } catch (err) {
    next(err);
  }
}

export async function listUsersHandler(_req: Request, res: Response, next: NextFunction) {
  try {
    const users = await listUsers();
    res.json(users);
  } catch (err) {
    next(err);
  }
}

export async function updateCurrentUserHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const input = updateUserSchema.parse(req.body);
    const user = await updateUser(req.user!.sub, input);
    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    res.json(user);
  } catch (err) {
    if (err instanceof EmailInUseError) {
      res.status(409).json({ error: err.message });
      return;
    }
    next(err);
  }
}

export async function deleteCurrentUserHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const deleted = await deleteUser(req.user!.sub);
    if (!deleted) {
      res.status(404).json({ error: "User not found" });
      return;
    }
    res.status(204).send();
  } catch (err) {
    next(err);
  }
}
