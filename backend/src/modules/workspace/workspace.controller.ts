import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { UnsafeUrlError, FetchFailedError, SourceTooLargeError } from "@infra/net/safe-fetch";
import { SandboxUnavailableError } from "@infra/sandbox/docker-sandbox";
import { SourceTooComplexError } from "@infra/parsing/parser";
import { AiUnavailableError } from "@infra/ai/code-review-chain";
import { saveWorkspaceRun } from "@modules/workspace-history/workspace-history.service";
import type { WorkspaceRunKind, WorkspaceRunSource } from "@modules/workspace-history/workspace-history.types";
import { buildCompareTrace, buildDynamicTrace, buildRefactorTrace, buildStaticTrace, type CompareSide } from "@modules/traceability/trace-builder";
import type { Trace } from "@modules/traceability/workspace-trace.types";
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
  analyzeStaticDetailed,
  compareSources,
  fetchSource,
  generateSnippetRefactor,
  getSupportedLanguages,
  resolveWorkspaceWeightsDetailed,
  UnsupportedLanguageError,
  type EcqsReport,
  type StaticAnalysisDetailed,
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
  id?: string,
  trace?: Trace | null
): Promise<string | null> {
  try {
    const run = await saveWorkspaceRun({ id, kind, userId, sourceA, sourceB, result, trace });
    return run.id;
  } catch (err) {
    console.error("Failed to auto-save workspace run", err);
    return null;
  }
}

// The Trace is a record of the run, never a precondition for it: a failure while building it is logged and the run
// carries on without one.
function tryBuildTrace(build: (saved: boolean) => Trace): ((saved: boolean) => Trace) | null {
  try {
    build(true);
    return build;
  } catch (err) {
    console.error("Failed to build trace", err);
    return null;
  }
}

// Saves a run together with its trace. The trace is built as "saved" first; if the save fails the response carries a
// trace rebuilt as "not saved" (spec 7), so the log never claims a record that does not exist.
async function saveWithTrace(
  kind: WorkspaceRunKind,
  userId: string,
  sourceA: WorkspaceRunSource,
  sourceB: WorkspaceRunSource | null,
  result: unknown,
  id: string,
  build: (saved: boolean) => Trace
): Promise<{ runId: string | null; trace: Trace | null }> {
  const builder = tryBuildTrace(build);
  const runId = await saveRunSafely(kind, userId, sourceA, sourceB, result, id, builder ? builder(true) : null);
  return { runId, trace: builder ? builder(runId !== null) : null };
}

// Failures a user can understand and act on get their own status and a friendly sentence; everything else is
// left to the app-wide handler (which never leaks internals).
function handleWorkspaceError(err: unknown, res: Response, next: NextFunction) {
  if (err instanceof UnsupportedLanguageError) {
    res.status(400).json({ error: err.message, code: "UnsupportedLanguage" });
    return;
  }
  if (err instanceof SourceTooComplexError) {
    res.status(422).json({ error: err.message, code: "SourceTooComplex" });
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
// the stored result so the response, history and any export agree. rootHash is the root of the trace's hash chain.
function buildAuditBlock(ecqs: EcqsReport, traceId: string, saved: boolean, rootHash: string | null) {
  const audit = ecqs.audit;
  return {
    status: saved ? "DURABLE" : "NON_DURABLE",
    traceId,
    rootHash,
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

function compareSide(runId: string | null, source: WorkspaceRunSource, detailed: StaticAnalysisDetailed, trace: Trace | null): CompareSide {
  return {
    runId,
    source,
    score: detailed.result.ecqs.score,
    counts: trace?.counts ?? null,
    signalNames: detailed.derivation.signals.map((s) => s.name),
    weights: detailed.derivation.weights as unknown as Record<string, number>,
  };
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
    const detailed = await analyzeStaticDetailed(input.code, input.language, input.filename, weights);
    const result = detailed.result;
    attachWeightResolution(result.ecqs, resolution);
    const source: WorkspaceRunSource = { filename: input.filename ?? `snippet.${input.language}`, language: input.language, code: input.code };
    const traceId = randomUUID();
    const createdAt = new Date().toISOString();
    const { runId, trace } = await saveWithTrace("static", req.user!.sub, source, null, result, traceId, (saved) =>
      buildStaticTrace({ traceId, source, result, evidence: detailed.evidence, derivation: detailed.derivation, saved, createdAt })
    );
    res.json({ ...result, runId, trace, audit: buildAuditBlock(result.ecqs, traceId, runId !== null, trace?.rootHash ?? null) });
  } catch (err) {
    handleWorkspaceError(err, res, next);
  }
}

export async function dynamicAnalysisHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const input = dynamicAnalysisSchema.parse(req.body);
    const result = await analyzeDynamic(input.code, input.language);
    // An unsupported language never ran anything, so it is not a run: nothing to save or trace.
    if (!result.supported) {
      res.json({ ...result, runId: null, trace: null });
      return;
    }
    const source: WorkspaceRunSource = { filename: input.filename ?? `snippet.${input.language}`, language: input.language, code: input.code };
    const traceId = randomUUID();
    const createdAt = new Date().toISOString();
    const { runId, trace } = await saveWithTrace("dynamic", req.user!.sub, source, null, result, traceId, (saved) => buildDynamicTrace({ traceId, source, result, saved, createdAt }));
    res.json({ ...result, runId, trace });
  } catch (err) {
    handleWorkspaceError(err, res, next);
  }
}

export async function refactorSnippetHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const input = refactorSnippetSchema.parse(req.body);
    const result = await generateSnippetRefactor(input.code, input.language, input.filename);
    const source: WorkspaceRunSource = { filename: input.filename, language: input.language, code: input.code };
    const traceId = randomUUID();
    const createdAt = new Date().toISOString();
    const { runId, trace } = await saveWithTrace("refactor", req.user!.sub, source, null, result, traceId, (saved) =>
      buildRefactorTrace({ traceId, source, suggestions: result.suggestions, saved, createdAt })
    );
    res.status(201).json({ ...result, runId, trace });
  } catch (err) {
    handleWorkspaceError(err, res, next);
  }
}

export async function compareSnippetsHandler(req: Request, res: Response, next: NextFunction) {
  try {
    const input = compareSnippetsSchema.parse(req.body);
    const { weights, resolution } = await resolveWorkspaceWeightsDetailed(req.user!.sub, input.weightProfileId);
    const { fullStaticResult, detailed, ...comparison } = await compareSources(input, weights);
    attachWeightResolution(fullStaticResult.A.ecqs, resolution);
    attachWeightResolution(fullStaticResult.B.ecqs, resolution);

    const traceIdA = randomUUID();
    const traceIdB = randomUUID();
    const traceIdCompare = randomUUID();
    const createdAt = new Date().toISOString();
    const staticTrace = (side: "A" | "B", traceId: string, source: WorkspaceRunSource) => (saved: boolean) =>
      buildStaticTrace({ traceId, source, result: fullStaticResult[side], evidence: detailed[side].evidence, derivation: detailed[side].derivation, saved, createdAt });
    const [savedA, savedB] = await Promise.all([
      saveWithTrace("static", req.user!.sub, input.sourceA, null, fullStaticResult.A, traceIdA, staticTrace("A", traceIdA, input.sourceA)),
      saveWithTrace("static", req.user!.sub, input.sourceB, null, fullStaticResult.B, traceIdB, staticTrace("B", traceIdB, input.sourceB)),
    ]);
    const withStaticLinks = { ...comparison, staticRunId: { A: savedA.runId, B: savedB.runId } };
    const { runId: compareRunId, trace } = await saveWithTrace("compare", req.user!.sub, input.sourceA, input.sourceB, withStaticLinks, traceIdCompare, (saved) =>
      buildCompareTrace({
        traceId: traceIdCompare,
        A: compareSide(savedA.runId, input.sourceA, detailed.A, savedA.trace),
        B: compareSide(savedB.runId, input.sourceB, detailed.B, savedB.trace),
        winner: comparison.winner,
        saved,
        createdAt,
      })
    );

    const savedAll = savedA.runId !== null && savedB.runId !== null && compareRunId !== null;
    res.json({
      ...withStaticLinks,
      runId: compareRunId,
      trace,
      audit: {
        status: savedAll ? "DURABLE" : "NON_DURABLE",
        traceId: traceIdCompare,
        rootHash: trace?.rootHash ?? null,
        sides: {
          A: buildAuditBlock(fullStaticResult.A.ecqs, traceIdA, savedA.runId !== null, savedA.trace?.rootHash ?? null),
          B: buildAuditBlock(fullStaticResult.B.ecqs, traceIdB, savedB.runId !== null, savedB.trace?.rootHash ?? null),
        },
      },
    });
  } catch (err) {
    handleWorkspaceError(err, res, next);
  }
}
