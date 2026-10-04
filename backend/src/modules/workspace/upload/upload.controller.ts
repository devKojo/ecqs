import type { NextFunction, Request, Response } from "express";
import { inspectUploadSchema, presignUploadSchema, readUploadSchema } from "./upload.types";
import { StorageNotConfiguredError, UploadNotFoundError, UploadRejectedError, createUploadUrl, inspectUpload, readUpload } from "./upload.service";
import { InvalidZipError, NotTextError, ZipEntryNotFoundError } from "./zip-extract";

// Expected failures (bad input, missing object, unconfigured storage) become
// clean 4xx/503 responses; anything else falls through to the error handler.
function handleUploadError(err: unknown, res: Response, next: NextFunction) {
  if (err instanceof UploadRejectedError) {
    res.status(err.status).json({ error: err.message });
  } else if (err instanceof InvalidZipError || err instanceof NotTextError || err instanceof ZipEntryNotFoundError) {
    res.status(400).json({ error: err.message });
  } else if (err instanceof UploadNotFoundError) {
    res.status(404).json({ error: err.message });
  } else if (err instanceof StorageNotConfiguredError) {
    res.status(503).json({ error: err.message });
  } else {
    next(err);
  }
}

export async function presignUploadHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const input = presignUploadSchema.parse(req.body);
    res.status(201).json(await createUploadUrl(req.user!.sub, input));
  } catch (err) {
    handleUploadError(err, res, next);
  }
}

export async function inspectUploadHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const input = inspectUploadSchema.parse(req.body);
    res.json(await inspectUpload(req.user!.sub, input.key));
  } catch (err) {
    handleUploadError(err, res, next);
  }
}

export async function readUploadHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const input = readUploadSchema.parse(req.body);
    res.json(await readUpload(req.user!.sub, input.key, input.paths));
  } catch (err) {
    handleUploadError(err, res, next);
  }
}
