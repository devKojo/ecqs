import type { NextFunction, Request, RequestHandler, Response } from "express";
import multer from "multer";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";
import { readUploadSchema } from "./upload.types";
import {
  StorageNotConfiguredError,
  StorageUnavailableError,
  UploadNotFoundError,
  UploadRejectedError,
  readUpload,
  storeUpload,
} from "./upload.service";
import { InvalidZipError, MAX_SOURCE_BYTES, MAX_ZIP_BYTES, NotTextError, ZipEntryNotFoundError, formatLimit } from "./zip-extract";

// ---- request handling -------------------------------------------------------------
// Files are held in memory (they're small: <= 10 MB) and validated before any S3 write.
// The hard ceiling is the larger (ZIP) limit; the per-kind limit is enforced in the service.
const parseUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_ZIP_BYTES, files: 1, fields: 0 } }).single("file");

// multer rejects an oversized file mid-stream, before our service can see it - so this is
// where the friendly message has to come from, instead of a generic upload failure.
export const uploadMiddleware: RequestHandler = (req, res, next) => {
  parseUpload(req, res, (err?: unknown) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        res.status(413).json({
          error: `The file is too large. Source files can be at most ${formatLimit(MAX_SOURCE_BYTES)} and ZIP archives ${formatLimit(MAX_ZIP_BYTES)}.`,
        });
        return;
      }
      res.status(400).json({ error: 'Upload one file in the "file" field.' });
      return;
    }
    next(err);
  });
};

// 20 uploads per minute per user: without a limit this is an open pipe into the bucket
// for anyone holding a valid session.
export function createUploadLimiter(limit = 20): RequestHandler {
  return rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: (req) => req.user?.sub ?? ipKeyGenerator(req.ip ?? ""),
    message: { error: "Too many uploads. Please wait a minute and try again." },
  });
}

// Expected failures (bad input, missing object, storage trouble) become clean 4xx/5xx
// responses; anything else falls through to the error handler.
function handleUploadError(err: unknown, res: Response, next: NextFunction) {
  if (err instanceof UploadRejectedError) {
    res.status(err.status).json({ error: err.message });
  } else if (err instanceof InvalidZipError || err instanceof NotTextError || err instanceof ZipEntryNotFoundError) {
    res.status(400).json({ error: err.message });
  } else if (err instanceof UploadNotFoundError) {
    res.status(404).json({ error: err.message });
  } else if (err instanceof StorageUnavailableError) {
    res.status(err.status).json({ error: err.message });
  } else if (err instanceof StorageNotConfiguredError) {
    res.status(503).json({ error: err.message });
  } else {
    next(err);
  }
}

export async function uploadHandler(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.file) {
      res.status(400).json({ error: "Choose a file to upload" });
      return;
    }
    res.status(201).json(await storeUpload(req.user!.sub, req.file));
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
