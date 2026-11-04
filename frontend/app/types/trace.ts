// The stored Trace document, as the backend sends it (backend/src/modules/traceability/workspace-trace.types.ts). The UI
// draws the nodes as they are: it never recomputes a formula or a count.

import type { IsoCoverage } from "~/types/iso25010";

export type TraceGlyph = "pass" | "fail" | "dim";
export type TraceDecision = "flag" | "info" | "ok" | "ignore" | "none";
export type TraceNodeType = "stage" | "check" | "rule" | "inst" | "more" | "via" | "cont" | "defn";
export type TraceKind = "static" | "dynamic" | "refactor" | "compare";

export interface TraceNode {
  t: TraceNodeType;
  g?: TraceGlyph;
  n?: string;
  d: string;
  right?: string;
  dec?: TraceDecision;
  k?: TraceNode[];
  open?: boolean;
  cnt?: { p: number; f: number };
  ver?: boolean;
  /** Set by the UI while a line is re-checking. */
  run?: boolean;
  /** Assigned by the UI: a stable path used for open/closed state. */
  id?: string;
}

export interface TraceRuleRecord {
  id: string;
  group: string;
  statement: string;
  formula?: string;
  version: string;
  hash: string;
  path: string;
  evaluated: number | null;
  fired: number;
  applied: boolean;
  decision: TraceDecision;
  hidden?: number;
  listHash?: string;
  note?: string;
}

export interface Trace {
  schema: string;
  kind: TraceKind;
  traceId: string;
  prompt: string;
  rulebookHash: string;
  rootHash: string;
  methodSetHash: string | null;
  result: string;
  nodes: TraceNode[];
  rulebook: { head: string; rules: TraceRuleRecord[] };
  counts: { p: number; f: number };
  saved: boolean;
  /** The hash chain: one event per check. The verification page shows how many. */
  events?: { seq: number; stage: string; check: string; result: TraceGlyph }[];
  /** Static runs: how the run maps onto the ISO/IEC 25010 quality model. A read-only view; no score depends on it. */
  iso25010?: IsoCoverage | null;
  /** Hashes and size only; the trace never carries source text. */
  source?: { filename: string; language: string; lines: number; bytes: number; rawHash: string; canonicalHash: string } | null;
  createdAt: string;
}

export interface VerifyCheck {
  id: string;
  pass: boolean;
  detail: string;
}

export interface VerifyResult {
  ok: boolean;
  passed: number;
  total: number;
  checks: VerifyCheck[];
}

export type TraceView = "log" | "rulebook";
export type TraceMode = "report" | "trace";
