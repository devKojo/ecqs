import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { UnsafeUrlError, FetchFailedError, SourceTooLargeError } from "@infra/net/safe-fetch";
import { SandboxUnavailableError } from "@infra/sandbox/docker-sandbox";
import { AiUnavailableError } from "@infra/ai/code-review-chain";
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
  resolveWorkspaceWeightsDetailed,
  UnsupportedLanguageError,
  type EcqsReport,
  type WeightResolution,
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
  result: unknown,
  id?: string
): Promise<string | null> {
  try {
    const run = await saveWorkspaceRun({ id, kind, userId, sourceA, sourceB, result });
    return run.id;
  } catch (err) {
    console.error("Failed to auto-save workspace run", err);
    return null;
  }
}

// Failures a user can understand and act on get their own status and a friendly sentence; everything else is
// left to the app-wide handler (which never leaks internals).
function handleWorkspaceError(err: unknown, res: Response, next: NextFunction) {
  if (err instanceof UnsupportedLanguageError) {
    res.status(400).json({ error: err.message, code: "UnsupportedLanguage" });
    return;
  }
  if (err instanceof WeightProfileNotFoundError) {
    res.status(404).json({ error: err.message });
    return;
  }
  if (err instanceof AiUnavailableError) {
    res.status(502).json({ error: err.message, code: "AiUnavailable" });
    return;
  }
  if (err instanceof SandboxUnavailableError) {
    res.status(503).json({ error: err.message, code: "SandboxUnavailable" });
    return;
  }
  next(err);
}

// Response-level audit block (traceability spec 14.1, Phase A). `status` says whether the run was saved:
// DURABLE = saved, NON_DURABLE = computed but the save failed (best-effort mode). The honesty figures are copied from
// the stored result so the response, history and any export agree. rootHash arrives with the Phase B hash chain.
function buildAuditBlock(ecqs: EcqsReport, traceId: string, saved: boolean) {
  const audit = ecqs.audit;
  return {
    status: saved ? "DURABLE" : "NON_DURABLE",
    traceId,
    rootHash: null,
    policyId: audit?.policyId ?? null,
    metricVersion: audit?.metricVersion ?? null,
    scoreStatus: audit?.scoreStatus ?? null,
    measuredScore: audit?.measuredScore ?? null,
    scoreInterval: audit?.scoreInterval ?? null,
    measuredWeightShare: audit?.measuredWeightShare ?? null,
    weightResolution: audit?.weightResolution ?? null,
    dependencyChecks: audit?.dependencyChecks ?? null,
  };
}

function attachWeightResolution(ecqs: EcqsReport | undefined, resolution: WeightResolution) {
  if (ecqs?.audit) ecqs.audit.weightResolution = resolution;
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
    if (err instanceof UnsafeUrlError || err instanceof SourceTooLargeError) {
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
    const { weights, resolution } = await resolveWorkspaceWeightsDetailed(req.user!.sub, input.weightProfileId);
    const result = await analyzeStatic(input.code, input.language, input.filename, weights);
    attachWeightResolution(result.ecqs, resolution);
    const source: WorkspaceRunSource = { filename: input.filename ?? `snippet.${input.language}`, language: input.language, code: input.code };
    const traceId = randomUUID();
    const runId = await saveRunSafely("static", req.user!.sub, source, null, result, traceId);
    res.json({ ...result, runId, audit: buildAuditBlock(result.ecqs, traceId, runId !== null) });
  } catch (err) {
    handleWorkspaceError(err, res, next);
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
    handleWorkspaceError(err, res, next);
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
    handleWorkspaceError(err, res, next);
  }
}

export async function compareSnippetsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const input = compareSnippetsSchema.parse(req.body);
    const { weights, resolution } = await resolveWorkspaceWeightsDetailed(req.user!.sub, input.weightProfileId);
    const { fullStaticResult, ...comparison } = await compareSources(input, weights);
    attachWeightResolution(fullStaticResult.A.ecqs, resolution);
    attachWeightResolution(fullStaticResult.B.ecqs, resolution);

    const traceIdA = randomUUID();
    const traceIdB = randomUUID();
    const traceIdCompare = randomUUID();
    const [staticRunIdA, staticRunIdB] = await Promise.all([
      saveRunSafely("static", req.user!.sub, input.sourceA, null, fullStaticResult.A, traceIdA),
      saveRunSafely("static", req.user!.sub, input.sourceB, null, fullStaticResult.B, traceIdB),
    ]);
    const withStaticLinks = { ...comparison, staticRunId: { A: staticRunIdA, B: staticRunIdB } };
    const compareRunId = await saveRunSafely("compare", req.user!.sub, input.sourceA, input.sourceB, withStaticLinks, traceIdCompare);

    const savedAll = staticRunIdA !== null && staticRunIdB !== null && compareRunId !== null;
    res.json({
      ...withStaticLinks,
      runId: compareRunId,
      audit: {
        status: savedAll ? "DURABLE" : "NON_DURABLE",
        traceId: traceIdCompare,
        sides: { A: buildAuditBlock(fullStaticResult.A.ecqs, traceIdA, staticRunIdA !== null), B: buildAuditBlock(fullStaticResult.B.ecqs, traceIdB, staticRunIdB !== null) },
      },
    });
  } catch (err) {
    handleWorkspaceError(err, res, next);
  }
}
