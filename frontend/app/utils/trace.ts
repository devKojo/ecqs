import type { Trace, TraceNode, TraceRuleRecord, VerifyResult } from "~/types/trace";

// Pure helpers for the Trace view (traceability UI spec 4, 5, 8, 9). No Vue here, so the logic is easy to reason about.

export const SPINNER_FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"] as const;

// Gives every node a stable path id ("s0.1.2") so open/closed state survives re-renders.
export function assignIds(nodes: TraceNode[], prefix: string): TraceNode[] {
  nodes.forEach((n, i) => {
    n.id = `${prefix}${i}`;
    if (n.k?.length) assignIds(n.k, `${n.id}.`);
  });
  return nodes;
}

// Stages with a failure open by themselves, and so do the checks that explain it; a stage that fully passed stays closed.
export function initialOpen(nodes: TraceNode[], set = new Set<string>()): Set<string> {
  for (const n of nodes) {
    if (n.open) set.add(n.id!);
    if (n.k) initialOpen(n.k, set);
  }
  return set;
}

export interface Row {
  node: TraceNode;
  depth: number;
}

// The lines currently visible, in order: a node's children appear only while it is open.
export function visibleRows(nodes: TraceNode[], open: ReadonlySet<string>): Row[] {
  const out: Row[] = [];
  const walk = (list: TraceNode[], depth: number) => {
    for (const node of list) {
      out.push({ node, depth });
      if (node.k?.length && open.has(node.id!)) walk(node.k, depth + 1);
    }
  };
  walk(nodes, 0);
  return out;
}

// What a screen reader says for a line (spec 9): result first, decision last.
export function spoken(node: TraceNode): string {
  const result = node.run ? "running" : node.g === "pass" ? "passed" : node.g === "fail" ? "failed" : node.g === "dim" ? "not applicable" : "";
  const parts = [node.n, node.d, node.right, node.dec && node.dec !== "none" ? node.dec : ""].filter(Boolean);
  return (result ? `${result}: ` : "") + parts.join(", ");
}

// The line as text, with its formula and decision, for the copy key (c).
export function lineText(node: TraceNode): string {
  const mark = node.g === "pass" ? "✓" : node.g === "fail" ? "✗" : "·";
  return `${mark} ${[node.n, node.d, node.right ?? (node.dec && node.dec !== "none" ? node.dec : "")].filter(Boolean).join("  ")}`;
}

// The rulebook view (spec 5): every rule applied in this run, one line each, grouped like the log. Enter on a rule opens
// its stored definition: formula, version and hash, and implementation path.
export function rulebookNodes(rules: TraceRuleRecord[]): TraceNode[] {
  const groups = new Map<string, TraceRuleRecord[]>();
  for (const r of rules) groups.set(r.group, [...(groups.get(r.group) ?? []), r]);
  return [...groups.entries()].map(([group, list]) => {
    const failed = list.some((r) => !r.applied && r.decision === "none");
    const fired = list.reduce((s, r) => s + (r.fired > 0 ? 1 : 0), 0);
    return {
      t: "stage" as const,
      g: failed ? ("fail" as const) : ("pass" as const),
      n: group,
      d: `${list.length} rule${list.length === 1 ? "" : "s"}${fired ? ` · ${fired} fired` : ""}`,
      open: fired > 0 || failed,
      k: list.map((r) => ({
        t: "rule" as const,
        g: !r.applied ? (r.decision === "none" ? ("fail" as const) : ("dim" as const)) : ("pass" as const),
        n: r.id,
        d: r.statement,
        right: r.applied ? `${r.evaluated === null ? "" : `${r.evaluated} evaluated`}${r.evaluated !== null && r.fired ? " · " : ""}${r.fired ? `${r.fired} fired` : r.evaluated === null ? "0 fired" : ""}` : (r.note ?? "not applied"),
        dec: r.decision,
        k: [
          ...(r.formula ? [{ t: "defn" as const, n: "formula", d: r.formula }] : []),
          { t: "defn" as const, n: "version", d: `${r.version} · hash ${shortHash(r.hash)}` },
          { t: "defn" as const, n: "path", d: r.path },
          ...(r.listHash ? [{ t: "defn" as const, n: "cases", d: `${r.evaluated ?? "?"} evaluated · ${r.hidden ?? 0} not drawn · list hash ${shortHash(r.listHash)}` }] : []),
        ],
      })),
    };
  });
}

export function shortHash(hash: string): string {
  const hex = hash.replace(/^sha256:/, "");
  return hex.length > 8 ? `${hex.slice(0, 4)}…${hex.slice(-4)}` : hex;
}

// Replaces the VERIFY stage's lines with a fresh verification result, leaving every other line untouched.
export function withVerification(nodes: TraceNode[], result: VerifyResult): TraceNode[] {
  return nodes.map((n) =>
    n.ver
      ? {
          ...n,
          run: false,
          g: result.ok ? "pass" : "fail",
          d: `${result.passed} of ${result.total} checks`,
          open: !result.ok,
          cnt: { p: result.passed, f: result.total - result.passed },
          k: result.checks.map((c) => ({ t: "check" as const, g: c.pass ? ("pass" as const) : ("fail" as const), n: c.id, d: c.detail })),
        }
      : n
  );
}

// The two counts shown in the Report | Trace switch.
export function traceCounts(trace: Trace | null | undefined): { p: number; f: number } | null {
  return trace ? trace.counts : null;
}
