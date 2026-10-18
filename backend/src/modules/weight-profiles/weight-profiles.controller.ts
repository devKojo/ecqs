import type { NextFunction, Request, Response } from "express";
import { createWeightProfileSchema, updateWeightProfileSchema } from "./weight-profiles.types";
import { DefaultProfileDeletionError, WeightProfileNotFoundError, create, list, remove, setDefault, update } from "./weight-profiles.service";

export async function listWeightProfilesHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await list(req.user!.sub));
  } catch (err) {
    next(err);
  }
}

export async function createWeightProfileHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const input = createWeightProfileSchema.parse(req.body);
    res.status(201).json(await create(req.user!.sub, input));
  } catch (err) {
    next(err);
  }
}

export async function updateWeightProfileHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const input = updateWeightProfileSchema.parse(req.body);
    res.json(await update(req.user!.sub, req.params.id, input));
  } catch (err) {
    if (err instanceof WeightProfileNotFoundError) {
      res.status(404).json({ error: err.message });
      return;
    }
    next(err);
  }
}

export async function setDefaultWeightProfileHandler(req: Request, res: Response, next: NextFunction) {
  try {
    res.json(await setDefault(req.user!.sub, req.params.id));
  } catch (err) {
    if (err instanceof WeightProfileNotFoundError) {
      res.status(404).json({ error: err.message });
      return;
    }
    next(err);
  }
}

export async function deleteWeightProfileHandler(req: Request, res: Response, next: NextFunction) {
  try {
    await remove(req.user!.sub, req.params.id);
    res.status(204).send();
  } catch (err) {
    if (err instanceof DefaultProfileDeletionError) {
      res.status(409).json({ error: err.message });
      return;
    }
    if (err instanceof WeightProfileNotFoundError) {
      res.status(404).json({ error: err.message });
      return;
    }
    next(err);
  }
}
