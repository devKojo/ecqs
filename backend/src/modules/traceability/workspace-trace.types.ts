import type { EvaluationDerivation } from "@modules/scoring/derivation";
import type { IsoCoverage } from "@modules/scoring/quality-model/coverage";

// The stored Trace (traceability spec 3, 4, 5 and 8). One document per run, built when the run completes and saved with
// it, so history shows the rules and numbers as they were then. The node shape is the shape the terminal draws:
// caret, glyph, name, result, decision (spec 4), so the UI renders the document without re-deriving anything.

export const TRACE_SCHEMA = "ecqs.trace/1";

// Two glyphs carry results; "dim" is not applicable and is never counted. Running and queued are drawn by the UI only.
export type TraceGlyph = "pass" | "fail" | "dim";

// What a rule decided about a case (spec 5): reported, shown but not scored, passed the test, excluded by another rule.
export type TraceDecision = "flag" | "info" | "ok" | "ignore" | "none";

export type TraceNodeType = "stage" | "check" | "rule" | "inst" | "more" | "via" | "cont" | "defn";

export interface TraceNode {
  t: TraceNodeType;
  g?: TraceGlyph;
  /** Name column: stage, check or rule id, or an instance label such as L212. */
  n?: string;
  /** Detail text: the formula with real numbers substituted, then the result. */
  d: string;
  /** Right-edge text that replaces the decision word, such as "7 evaluated · 3 fired". */
  right?: string;
  dec?: TraceDecision;
  k?: TraceNode[];
  /** Opens by itself: a stage with a failure, and the checks that explain it. */
  open?: boolean;
  /** Stage totals. Only individual checks are counted, and a failure is counted once where it began. */
  cnt?: { p: number; f: number };
  /** The VERIFY stage: the UI re-runs it on demand. */
  ver?: boolean;
}

export type TraceKind = "static" | "dynamic" | "refactor" | "compare";

// One line of the rulebook view (spec 5): a rule that applied to this run, its stored definition, and how many cases it
// saw and decided on.
export interface TraceRuleRecord {
  id: string;
  group: string;
  statement: string;
  formula?: string;
  version: string;
  /** sha256 of this rule's definition. */
  hash: string;
  /** Repo-relative path of the implementation. */
  path: string;
  /** Cases the rule evaluated; null where the detector does not report how many candidates it looked at. */
  evaluated: number | null;
  fired: number;
  applied: boolean;
  decision: TraceDecision;
  /** Cases not drawn as lines: shown + hidden always equals evaluated, and listHash covers the full list. */
  hidden?: number;
  listHash?: string;
  /** Why the rule did not apply, or what its count means. */
  note?: string;
}

// One event per check, chained by hash so any later edit to a recorded line breaks verification (spec 7).
export interface TraceEvent {
  seq: number;
  stage: string;
  check: string;
  result: TraceGlyph;
  detail: string;
  prev: string;
  hash: string;
}

export interface TraceSourceFacts {
  filename: string;
  language: string;
  lines: number;
  bytes: number;
  rawHash: string;
  canonicalHash: string;
}

export interface Trace {
  schema: typeof TRACE_SCHEMA;
  kind: TraceKind;
  traceId: string;
  prompt: string;
  /** Short hash shown at the right of the prompt line. */
  rulebookHash: string;
  /** Hash of the last event: identifies the whole log. */
  rootHash: string;
  methodSetHash: string | null;
  /** Last line of the log: carries the outcome so nothing is lost when the report is hidden. */
  result: string;
  nodes: TraceNode[];
  rulebook: { head: string; rules: TraceRuleRecord[] };
  events: TraceEvent[];
  counts: { p: number; f: number };
  /** Whether the run was saved. When false, Export is disabled (spec 7). */
  saved: boolean;
  source: TraceSourceFacts | null;
  /** Static runs: the stored inputs the formulas are recomputed from. No source text. */
  derivation: EvaluationDerivation | null;
  /** Static runs: how the run maps onto the ISO/IEC 25010 quality model (a read-only view; no score depends on it). */
  iso25010?: IsoCoverage | null;
  /** Compare runs: the two static traces this comparison refers to. */
  refs?: { A: string | null; B: string | null };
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
