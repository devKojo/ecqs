import { describe, expect, it } from "vitest";
import { analyzeStaticDetailed } from "@modules/workspace/workspace.service";
import { buildCompareTrace, buildDynamicTrace, buildRefactorTrace, buildStaticTrace } from "./trace-builder";
import { verifyTrace } from "./trace-verify";
import { verifyChain } from "./trace-chain";
import { buildProof, ExportRefusedError } from "./trace.service";
import { locateSnippet } from "./locate";
import type { Trace, TraceNode } from "./workspace-trace.types";

const PY = `
def build_index(items, flag):
    out = []
    for item in items:
        if item and flag:
            out.append(item)
    return out

def render(x):
    return x

TOKEN = "Xk9#mQ7$pL2!vN8@rT4^wZ1&"
`;

const WEIGHTS = { ms: 0.25, ais: 0.2, ss: 0.2, ts: 0.15, ds: 0.1, ps: 0.1 };

async function staticTrace(code: string, language: string, saved = true): Promise<Trace> {
  const source = { filename: `snippet.${language === "python" ? "py" : "js"}`, language, code };
  const detailed = await analyzeStaticDetailed(code, language, source.filename, WEIGHTS);
  return buildStaticTrace({ traceId: "11111111-2222-3333-4444-555555555555", source, result: detailed.result, evidence: detailed.evidence, derivation: detailed.derivation, saved, createdAt: "2026-11-04T00:00:00.000Z" });
}

const walk = (nodes: TraceNode[], fn: (n: TraceNode) => void) => nodes.forEach((n) => (fn(n), n.k && walk(n.k, fn)));
const find = (nodes: TraceNode[], name: string): TraceNode | undefined => {
  let hit: TraceNode | undefined;
  walk(nodes, (n) => {
    if (!hit && n.n === name) hit = n;
  });
  return hit;
};

describe("static trace", () => {
  it("has the seven stages, in order, and the total on its WEIGHT line", async () => {
    const t = await staticTrace(PY, "python");
    expect(t.nodes.map((n) => n.n)).toEqual(["SOURCE", "ANALYSE", "NORMALISE", "AGGREGATE", "WEIGHT", "VERIFY", "COMMIT"]);
    expect(find(t.nodes, "WEIGHT")!.d).toBe(`Σ wᵢ·Cᵢ = ${t.derivation!.total.toFixed(1)}`);
    expect(t.result.startsWith(t.derivation!.total.toFixed(1))).toBe(true);
  });

  it("marks ESLint as one failure for python, and not again in the signals that depend on it", async () => {
    const t = await staticTrace(PY, "python");
    expect(find(t.nodes, "eslint")!.g).toBe("fail");
    expect(find(t.nodes, "eslint")!.d).toContain("no rules for python");
    expect(find(t.nodes, "eslint errors")!.g).toBe("dim");
    expect(find(t.nodes, "ANALYSE")!.open).toBe(true);
  });

  it("reports the defaulted components as failures, counted once each", async () => {
    const t = await staticTrace(PY, "python");
    expect(find(t.nodes, "architecture")).toMatchObject({ g: "fail", d: "fixed 100 · not measured" });
    expect(find(t.nodes, "testing")).toMatchObject({ g: "fail", d: "fixed 70 · not measured" });
    expect(find(t.nodes, "AGGREGATE")!.cnt!.f).toBe(2);
  });

  it("counts only checks, and the counts add up across stages", async () => {
    const t = await staticTrace(PY, "python");
    let p = 0;
    let f = 0;
    for (const s of t.nodes) for (const c of s.k ?? []) if (c.t === "check") (c.g === "pass" ? p++ : c.g === "fail" ? f++ : 0);
    expect(t.counts).toEqual({ p, f });
  });

  it("records every rule applied with a definition hash, and the rulebook hash is stable", async () => {
    const a = await staticTrace(PY, "python");
    const b = await staticTrace(PY, "python");
    expect(a.rulebookHash).toBe(b.rulebookHash);
    expect(a.rootHash).toBe(b.rootHash);
    for (const r of a.rulebook.rules) expect(r.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(a.rulebook.rules.find((r) => r.id === "es.rules")).toMatchObject({ applied: false });
  });

  it("keeps shown plus hidden equal to evaluated for the rules that collapse instances", async () => {
    const many = Array.from({ length: 12 }, (_, i) => `function f${i}(a){ if(a&&a>1){return 1;} return 2; }`).join("\n");
    const t = await staticTrace(many, "javascript");
    const rule = t.rulebook.rules.find((r) => r.id === "cc.count")!;
    const node = find(t.nodes, "cc.count")!;
    const drawn = node.k!.filter((n) => n.t === "inst").length;
    const hiddenLine = node.k!.find((n) => n.t === "more");
    const hidden = hiddenLine ? Number(hiddenLine.n!.split(" ")[0]) : 0;
    expect(rule.evaluated).toBe(12);
    expect(drawn + hidden).toBe(12);
    expect(rule.listHash).toMatch(/^sha256:/);
  });

  it("never carries source text or a secret literal", async () => {
    const t = await staticTrace(PY, "python");
    const text = JSON.stringify(t);
    expect(text).not.toContain("Xk9#");
    expect(text).not.toContain("build_index(items");
    expect(t.source!.rawHash).toMatch(/^sha256:/);
  });

  it("passes its own verification, and a tampered line breaks the chain", async () => {
    const t = await staticTrace(PY, "python");
    expect(verifyTrace(t).ok).toBe(true);
    expect(verifyChain(t.events, t.rootHash).ok).toBe(true);
    const tampered = { ...t, events: t.events.map((e, i) => (i === 3 ? { ...e, detail: "edited" } : e)) };
    expect(verifyTrace(tampered).checks.find((c) => c.id === "v-05")!.pass).toBe(false);
  });

  it("fails v-03 when the stored total is altered", async () => {
    const t = await staticTrace(PY, "python");
    const bad = { ...t, derivation: { ...t.derivation!, total: t.derivation!.total + 1 } };
    expect(verifyTrace(bad).checks.find((c) => c.id === "v-03")!.pass).toBe(false);
  });

  it("fails v-04 when a stored normalised value is altered", async () => {
    const t = await staticTrace(PY, "python");
    const signals = t.derivation!.signals.map((s, i) => (i === 0 ? { ...s, normalised: s.normalised - 5 } : s));
    expect(verifyTrace({ ...t, derivation: { ...t.derivation!, signals } }).checks.find((c) => c.id === "v-04")!.pass).toBe(false);
  });

  it("flags a secret pattern if one reaches the trace", async () => {
    const t = await staticTrace(PY, "python");
    const leaked = { ...t, nodes: [...t.nodes, { t: "stage" as const, n: "X", d: "AKIAABCDEFGHIJKLMNOP" }] };
    expect(verifyTrace(leaked).checks.find((c) => c.id === "v-07")!.pass).toBe(false);
  });

  it("shows COMMIT as a failure and refuses export when the run was not saved", async () => {
    const t = await staticTrace(PY, "python", false);
    expect(find(t.nodes, "COMMIT")!.g).toBe("fail");
    expect(() => buildProof(t)).toThrow(ExportRefusedError);
  });

  it("tags every AGGREGATE check with where the standard places the dimension, never claiming more than the mapping", async () => {
    const t = await staticTrace(PY, "python");
    const aggregate = t.nodes.find((n) => n.n === "AGGREGATE")!;
    const tags = aggregate.k!.map((c) => c.k!.find((x) => x.t === "via" && x.d.includes("iso25010"))!.d);
    expect(tags).toHaveLength(6);
    expect(tags.find((d) => d.includes("Modularity"))).toContain("(sub-characteristic)");
    expect(tags.find((d) => d.includes("no 25010 attribute"))).toContain("Analysability");
    // Performance is a Maintainability proxy, never Performance efficiency.
    expect(tags.some((d) => d.includes("Performance efficiency"))).toBe(false);
    expect(tags.filter((d) => d.includes("Testability") && d.includes("(proxy)"))).toHaveLength(2);
  });

  it("carries the ISO/IEC 25010 coverage in the trace and in the proof export", async () => {
    const t = await staticTrace(PY, "python");
    expect(t.iso25010?.totals.subCharacteristics).toBe(31);
    expect(buildProof(t).iso25010).toEqual(t.iso25010);
  });

  it("keeps the tag out of the hash chain's check events, so tagging cannot break verification", async () => {
    const t = await staticTrace(PY, "python");
    expect(verifyTrace(t).ok).toBe(true);
    expect(t.events.every((e) => !e.detail.includes("iso25010"))).toBe(true);
  });

  it("exports a proof for a saved, verified run", async () => {
    const t = await staticTrace(PY, "python");
    const proof = buildProof(t);
    expect(proof.rootHash).toBe(t.rootHash);
    expect(proof.verification.ok).toBe(true);
    expect(proof.note).toMatch(/No source text/);
  });

  it("shows a php run's OWASP detector as not measured rather than clean", async () => {
    const t = await staticTrace("<?php\nfunction a($x){ return $x; }\n", "php");
    expect(find(t.nodes, "owasp")).toMatchObject({ g: "fail" });
  });
});

describe("dynamic trace", () => {
  const source = { filename: "snippet.py", language: "python", code: "raise SystemExit(1)" };
  it("records the enforced sandbox limits and an exit code", () => {
    const t = buildDynamicTrace({ traceId: "aaaaaa-bbbb", source, result: { supported: true, exitCode: 1, output: "x", durationMs: 420, timedOut: false, supportedLanguages: [] }, saved: true });
    expect(find(t.nodes, "sbx.network")!.d).toBe("network disabled");
    expect(find(t.nodes, "sbx.limits")!.d).toMatch(/memory \d+ MB · 1 vCPU · 128 PIDs/);
    expect(find(t.nodes, "run.exit")).toMatchObject({ g: "fail", d: "exit 1" });
    expect(t.result).toBe("exited 1 after 0.42 s");
    expect(verifyTrace(t).ok).toBe(true);
  });
  it("reports an unsupported language as a failure", () => {
    const t = buildDynamicTrace({ traceId: "aaaaaa-bbbb", source, result: { supported: false, exitCode: null, output: "", durationMs: 0, timedOut: false, supportedLanguages: [] }, saved: true });
    expect(find(t.nodes, "run.exit")!.g).toBe("fail");
    expect(t.result).toContain("not run");
  });
  it("flags a timeout", () => {
    const t = buildDynamicTrace({ traceId: "aaaaaa-bbbb", source, result: { supported: true, exitCode: 124, output: "", durationMs: 30000, timedOut: true, supportedLanguages: [] }, saved: true });
    expect(find(t.nodes, "run.timeout")!.g).toBe("fail");
    expect(t.result).toContain("timed out");
  });
});

describe("refactor trace", () => {
  const code = "def a():\n    x = 1\n    return x\n";
  it("locates suggestions exactly, tolerantly, or not at all", () => {
    const t = buildRefactorTrace({ traceId: "cccccc-dddd", source: { filename: "a.py", language: "python", code }, suggestions: [{ before: "x = 1" }, { before: "        return x" }, { before: "missing()" }], saved: true });
    const matches = t.nodes.find((n) => n.n === "LOCATE")!.k!;
    expect(matches[0]).toMatchObject({ g: "pass", d: "#1 exact match at L2" });
    expect(matches[1]).toMatchObject({ g: "pass", d: "#2 whitespace-tolerant match at L3" });
    expect(matches[2]).toMatchObject({ g: "fail" });
    expect(t.result).toBe("2 of 3 suggestions can be applied");
  });
  it("matches the Workspace's own matcher", () => {
    expect(locateSnippet("a\n  b\nc", "b")).toEqual({ kind: "exact", line: 2 });
    expect(locateSnippet("a\n  b\nc", "\nb\n".trim().replace("b", "  b ").slice(0, 0) + "b")).not.toBeNull();
    expect(locateSnippet("a", "   ")).toBeNull();
  });
  it("tags the model step as not recomputed and truncates long input", () => {
    const t = buildRefactorTrace({ traceId: "cccccc-dddd", source: { filename: "a.py", language: "python", code: "x".repeat(8000) }, suggestions: [], saved: true });
    expect(t.nodes.find((n) => n.n === "MODEL")!.d).toBe("llm · not recomputed");
    expect(find(t.nodes, "ref.truncate")!.d).toContain("first 6,000 of 8,000");
  });
});

describe("compare trace", () => {
  const side = (score: number, signals: string[]) => ({ runId: "r1111111", source: { filename: "a.py", language: "python", code: "x" }, score, counts: { p: 20, f: 3 }, signalNames: signals, weights: WEIGHTS });
  it("states that the score decides the winner, and flags unequal checks", () => {
    const t = buildCompareTrace({ traceId: "eeeeee-ffff", A: side(55, ["a", "b"]), B: side(71, ["a", "b", "c"]), winner: "B", saved: true });
    expect(find(t.nodes, "same checks")!.g).toBe("fail");
    expect(find(t.nodes, "winner")!.d).toContain("decided by ECQS score");
    expect(t.result).toBe("A 55.0 · B 71.0 · score favours B");
    expect(verifyTrace(t).ok).toBe(true);
  });
});
