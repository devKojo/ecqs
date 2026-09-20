import type { NextFunction, Request, Response } from "express";
import { UnsafeUrlError, FetchFailedError } from "@infra/net/safe-fetch";
import {
  compareSnippetsSchema,
  dynamicAnalysisSchema,
  fetchSourceSchema,
  refactorSnippetSchema,
  staticAnalysisSchema,
} from "./workspace.types";
import { analyzeDynamic, analyzeStatic, compareSources, fetchSource, generateSnippetRefactor, getSupportedLanguages } from "./workspace.service";

export function supportedLanguagesHandler(_req: Request, res: Response) {
  res.json(getSupportedLanguages());
}

export async function fetchSourceHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const input = fetchSourceSchema.parse(req.body);
    const result = await fetchSource(input.url);
    res.json(result);
  } catch (err) {
    if (err instanceof UnsafeUrlError) {
      res.status(400).json({ error: err.message });
      return;
    }
    if (err instanceof FetchFailedError) {
      res.status(502).json({ error: err.message });
      return;
    }
    next(err);
  }
}

export async function staticAnalysisHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const input = staticAnalysisSchema.parse(req.body);
    res.json(await analyzeStatic(input.code, input.language, input.filename));
  } catch (err) {
    next(err);
  }
}

export async function dynamicAnalysisHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const input = dynamicAnalysisSchema.parse(req.body);
    res.json(await analyzeDynamic(input.code, input.language));
  } catch (err) {
    next(err);
  }
}

export async function refactorSnippetHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const input = refactorSnippetSchema.parse(req.body);
    const result = await generateSnippetRefactor(input.code, input.language, input.filename);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
}

export async function compareSnippetsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const input = compareSnippetsSchema.parse(req.body);
    const result = await compareSources(input);
    res.json(result);
  } catch (err) {
    next(err);
  }
}
