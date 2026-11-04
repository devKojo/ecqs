import { contentHash } from "@shared/canonical-json";
import type { TraceEvent, TraceGlyph } from "./workspace-trace.types";

// The hash chain (traceability spec 7): each event's hash covers its own content and the previous event's hash, so the
// root identifies the whole log and an edit to any recorded line is detectable.

export const GENESIS = "sha256:" + "0".repeat(64);

type EventContent = Omit<TraceEvent, "prev" | "hash">;

export function eventHash(content: EventContent, prev: string): string {
  return contentHash({ ...content, prev });
}

export function chainEvents(items: EventContent[]): { events: TraceEvent[]; rootHash: string } {
  let prev = GENESIS;
  const events = items.map((item) => {
    const hash = eventHash(item, prev);
    const event: TraceEvent = { ...item, prev, hash };
    prev = hash;
    return event;
  });
  return { events, rootHash: prev };
}

// Recomputes every hash from the stored content. Returns the first sequence number that does not verify.
export function verifyChain(events: TraceEvent[], rootHash: string): { ok: boolean; brokenAt: number | null } {
  let prev = GENESIS;
  for (const e of events) {
    const content: EventContent = { seq: e.seq, stage: e.stage, check: e.check, result: e.result as TraceGlyph, detail: e.detail };
    if (e.prev !== prev || e.hash !== eventHash(content, prev)) return { ok: false, brokenAt: e.seq };
    prev = e.hash;
  }
  return prev === rootHash ? { ok: true, brokenAt: null } : { ok: false, brokenAt: events.length ? events[events.length - 1]!.seq : 0 };
}

// "9a1f…77c0": the short form shown in the log; the full value is in the stored trace and the export.
export function shortHash(hash: string): string {
  const hex = hash.replace(/^sha256:/, "");
  return hex.length > 8 ? `${hex.slice(0, 4)}…${hex.slice(-4)}` : hex;
}
