import { getWorkspaceRun } from "@modules/workspace-history/workspace-history.service";
import { verifyTrace } from "./trace-verify";
import type { Trace, VerifyResult } from "./workspace-trace.types";

// Read, verify and export a stored Trace (traceability spec 8). Runs are per user: another user's run is "not found".

export class TraceNotAvailableError extends Error {}
export class ExportRefusedError extends Error {}

export async function getRunTrace(runId: string, userId: string): Promise<Trace | null> {
  const run = await getWorkspaceRun(runId, userId);
  return run?.trace ?? null;
}

// Recomputes the hash chain and every formula from the stored inputs. Nothing is re-run and no model is called.
export async function verifyRunTrace(runId: string, userId: string): Promise<VerifyResult | null> {
  const trace = await getRunTrace(runId, userId);
  return trace ? verifyTrace(trace) : null;
}

export interface ProofDocument {
  schema: "ecqs.trace.proof/1";
  kind: Trace["kind"];
  traceId: string;
  prompt: string;
  rulebookHash: string;
  rootHash: string;
  methodSetHash: string | null;
  createdAt: string;
  counts: Trace["counts"];
  result: string;
  /** Hashes and sizes only: no source text. */
  source: Omit<NonNullable<Trace["source"]>, never> | null;
  log: Trace["nodes"];
  rules: Trace["rulebook"]["rules"];
  events: Trace["events"];
  derivation: Trace["derivation"];
  /** The ISO/IEC 25010 mapping of the run, when it has one. */
  iso25010: Trace["iso25010"] | null;
  verification: VerifyResult;
  note: string;
}

// The proof is one JSON file: the log, every rule with its definition, the hashes, the method set and the chain. It holds
// no source text (the trace never did) and is refused when the run was not saved or its integrity does not verify.
export function buildProof(trace: Trace): ProofDocument {
  if (!trace.saved) throw new ExportRefusedError("This run was not saved, so there is no durable record to export");
  const verification = verifyTrace(trace);
  if (!verification.ok) {
    const failed = verification.checks.filter((c) => !c.pass).map((c) => c.id).join(", ");
    throw new ExportRefusedError(`Integrity check failed (${failed}), so the proof cannot be exported`);
  }
  return {
    schema: "ecqs.trace.proof/1",
    kind: trace.kind,
    traceId: trace.traceId,
    prompt: trace.prompt,
    rulebookHash: trace.rulebookHash,
    rootHash: trace.rootHash,
    methodSetHash: trace.methodSetHash,
    createdAt: trace.createdAt,
    counts: trace.counts,
    result: trace.result,
    source: trace.source,
    log: trace.nodes,
    rules: trace.rulebook.rules,
    events: trace.events,
    derivation: trace.derivation,
    iso25010: trace.iso25010 ?? null,
    verification,
    note: "No source text and no secrets are included.",
  };
}
