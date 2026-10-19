import type { NextFunction, Request, Response } from "express";
import { UnsafeUrlError, FetchFailedError } from "@infra/net/safe-fetch";
import { SandboxUnavailableError } from "@infra/sandbox/docker-sandbox";
import { saveWorkspaceRun } from "@modules/workspace-history/workspace-history.service";
import type { WorkspaceRunKind, WorkspaceRunSource } from "@modules/workspace-history/workspace-history.types";
import {
  compareSnippetsSchema,
  dynamicAnalysisSchema,
  fetchSourceSchema,
  refactorSnippetSchema,
  staticAnalysisSchema,
} from "./workspace.types";
import { WeightProfileNotFoundError } from "@modules/weight-profiles/weight-profiles.service";
import {
  analyzeDynamic,
  analyzeStatic,
  compareSources,
  fetchSource,
  generateSnippetRefactor,
  getSupportedLanguages,
  resolveWorkspaceWeights,
} from "./workspace.service";

// Auto-save is best-effort: a persistence failure (e.g. the DB being
// briefly unreachable) must never turn a successful analysis into a failed
// response for the user, so callers get `null` back instead of a thrown
// error and the result is still returned either way.
async function saveRunSafely(
  kind: WorkspaceRunKind,
  userId: string,
  sourceA: WorkspaceRunSource,
  sourceB: WorkspaceRunSource | null,
  result: unknown
): Promise<string | null> {
  try {
    const run = await saveWorkspaceRun({ kind, userId, sourceA, sourceB, result });
    return run.id;
  } catch (err) {
    console.error("Failed to auto-save workspace run", err);
    return null;
  }
}

// An unknown weightProfileId is a client error, not a server failure.
function handleWeightProfileError(err: unknown, res: Response, next: NextFunction) {
  if (err instanceof WeightProfileNotFoundError) {
    res.status(404).json({ error: err.message });
    return;
  }
  next(err);
}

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
    const weights = await resolveWorkspaceWeights(req.user!.sub, input.weightProfileId);
    const result = await analyzeStatic(input.code, input.language, input.filename, weights);
    const source: WorkspaceRunSource = { filename: input.filename ?? `snippet.${input.language}`, language: input.language, code: input.code };
    const runId = await saveRunSafely("static", req.user!.sub, source, null, result);
    res.json({ ...result, runId });
  } catch (err) {
    handleWeightProfileError(err, res, next);
  }
}

export async function dynamicAnalysisHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const input = dynamicAnalysisSchema.parse(req.body);
    const result = await analyzeDynamic(input.code, input.language);
    const source: WorkspaceRunSource = { filename: input.filename ?? `snippet.${input.language}`, language: input.language, code: input.code };
    const runId = await saveRunSafely("dynamic", req.user!.sub, source, null, result);
    res.json({ ...result, runId });
  } catch (err) {
    if (err instanceof SandboxUnavailableError) {
      res.status(503).json({ error: err.message });
      return;
    }
    next(err);
  }
}

export async function refactorSnippetHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const input = refactorSnippetSchema.parse(req.body);
    const result = await generateSnippetRefactor(input.code, input.language, input.filename);
    const source: WorkspaceRunSource = { filename: input.filename, language: input.language, code: input.code };
    const runId = await saveRunSafely("refactor", req.user!.sub, source, null, result);
    res.status(201).json({ ...result, runId });
  } catch (err) {
    next(err);
  }
}

export async function compareSnippetsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const input = compareSnippetsSchema.parse(req.body);
    const weights = await resolveWorkspaceWeights(req.user!.sub, input.weightProfileId);
    const { fullStaticResult, ...comparison } = await compareSources(input, weights);

    const [staticRunIdA, staticRunIdB] = await Promise.all([
      saveRunSafely("static", req.user!.sub, input.sourceA, null, fullStaticResult.A),
      saveRunSafely("static", req.user!.sub, input.sourceB, null, fullStaticResult.B),
    ]);
    const withStaticLinks = { ...comparison, staticRunId: { A: staticRunIdA, B: staticRunIdB } };
    const compareRunId = await saveRunSafely("compare", req.user!.sub, input.sourceA, input.sourceB, withStaticLinks);

    res.json({ ...withStaticLinks, runId: compareRunId });
  } catch (err) {
    handleWeightProfileError(err, res, next);
  }
}
