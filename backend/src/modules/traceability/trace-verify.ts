import { canonicalJson } from "@shared/canonical-json";
import { evaluateExpression } from "@modules/scoring/ecqs-expr";
import { weightedTotal } from "@modules/scoring/derivation";
import { getMethod } from "@modules/scoring/method-registry";
import { CREDENTIAL_PATTERNS } from "@infra/signals/security-signals";
import { verifyChain } from "./trace-chain";
import type { Trace, VerifyCheck, VerifyResult } from "./workspace-trace.types";

// Verify (traceability spec 8, key v): re-check the hash chain and recompute every formula from the stored inputs.
// Nothing here reads the source or calls a model; a step that used a language model is never recomputed.

const EPS = 1e-9;
const near = (a: number, b: number) => Math.abs(a - b) <= EPS;
const inRange = (v: number) => Number.isFinite(v) && v >= -EPS && v <= 100 + EPS;

type Verifiable = Pick<Trace, "events" | "rootHash" | "derivation" | "nodes" | "rulebook">;

export function verifyTrace(trace: Verifiable): VerifyResult {
  const checks: VerifyCheck[] = [];
  const d = trace.derivation;

  if (d) {
    const w = Object.values(d.weights);
    const sum = w.reduce((s, v) => s + v, 0);
    const weightsOk = w.length === 6 && w.every((v) => Number.isFinite(v) && v >= 0) && near(sum, 1);
    checks.push({ id: "v-01", pass: weightsOk, detail: weightsOk ? `weights valid · six weights sum to ${(sum * 100).toFixed(0)}%` : `weights invalid · sum ${(sum * 100).toFixed(2)}%` });

    const values = [...d.signals.map((s) => s.normalised), ...d.components.map((c) => c.value), d.total];
    const bad = values.filter((v) => !inRange(v)).length;
    checks.push({ id: "v-02", pass: bad === 0, detail: bad === 0 ? "scores in range · every score and the total are in [0, 100]" : `${bad} values outside [0, 100]` });

    const recomputed = weightedTotal(d.componentScores, d.weights);
    const contributions = d.components.reduce((s, c) => s + c.contribution, 0);
    const totalOk = near(recomputed, d.total) && near(contributions, d.total);
    checks.push({ id: "v-03", pass: totalOk, detail: totalOk ? `total recomputed · ${d.total.toFixed(1)} = ${recomputed.toFixed(1)} within 1e-9` : `total mismatch · stored ${d.total} recomputed ${recomputed}` });

    let matched = 0;
    for (const s of d.signals) {
      const method = getMethod(s.methodId);
      if (!method) continue;
      try {
        if (near(evaluateExpression(method.operationalExpression, { v: s.raw }), s.normalised)) matched += 1;
      } catch {
        // an expression that cannot be evaluated counts as not matching
      }
    }
    const normOk = matched === d.signals.length;
    checks.push({ id: "v-04", pass: normOk, detail: `normalised recomputed · ${matched} of ${d.signals.length} signals match their expressions` });
  }

  const chain = verifyChain(trace.events, trace.rootHash);
  checks.push({ id: "v-05", pass: chain.ok, detail: chain.ok ? `hash chain · ${trace.events.length} events · chain verifies` : `hash mismatch at event ${chain.brokenAt}` });

  if (d) {
    const unmeasured = d.components.filter((c) => c.status === "DEFAULTED");
    // A defaulted component must have no signal behind it, and a measured averaged one must have at least one.
    const dishonest = d.components.filter((c) => (c.status === "DEFAULTED" && c.signals.length > 0) || (c.status === "MEASURED" && c.component !== "architecturalIntegrity" && c.signals.length === 0));
    checks.push({
      id: "v-06",
      pass: dishonest.length === 0,
      detail: dishonest.length === 0 ? `no unmeasured value counted as measured · ${unmeasured.length} not measured` : `${dishonest.length} components mislabelled`,
    });
  }

  const text = canonicalJson({ nodes: trace.nodes, rules: trace.rulebook.rules });
  const leaks = CREDENTIAL_PATTERNS.filter(({ pattern }) => pattern.test(text)).length;
  checks.push({ id: "v-07", pass: leaks === 0, detail: leaks === 0 ? "no secret patterns in evidence · 0 found" : `${leaks} secret patterns found in the trace` });

  const passed = checks.filter((c) => c.pass).length;
  return { ok: passed === checks.length, passed, total: checks.length, checks };
}
