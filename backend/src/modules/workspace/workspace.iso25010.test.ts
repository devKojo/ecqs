import { describe, expect, it } from "vitest";
import { analyzeStaticDetailed } from "./workspace.service";

// The ISO/IEC 25010 coverage on a real analysis: the states a reader sees must match what the score actually did.

const W = { ms: 0.25, ais: 0.2, ss: 0.2, ts: 0.15, ds: 0.1, ps: 0.1 };
const PY = "import os\ndef a(x): return x if x else None\nprint(a(1))\n";
const JS = "function a(x) { return x ? 1 : 2; }\nconsole.log(a(1));\n";
const PHP = "<?php\nfunction a($x) { return $x; }\n";

const signalOf = (coverage: NonNullable<Awaited<ReturnType<typeof analyzeStaticDetailed>>["result"]["ecqs"]["audit"]>["iso25010"], name: string) =>
  coverage!.characteristics.flatMap((c) => c.subs).flatMap((s) => s.signals).find((x) => x.name === name)!;

describe("ISO/IEC 25010 coverage in a Workspace run", () => {
  it("is attached to the audit block and does not change the score", async () => {
    const { result, derivation } = await analyzeStaticDetailed(PY, "python", "a.py", W);
    expect(result.ecqs.audit!.iso25010).toBeDefined();
    expect(result.ecqs.score).toBe(derivation.total);
  });

  it("skips ESLint for python: not scored, no stand-in value", async () => {
    const { result, derivation } = await analyzeStaticDetailed(PY, "python", "a.py", W);
    const s = signalOf(result.ecqs.audit!.iso25010, "eslintErrorDensity");
    expect(s).toMatchObject({ state: "FAILED_TO_EXTRACT", scored: false });
    expect(s.standIn).toBeUndefined();
    expect(s.reason).toMatch(/no eslint rules for python/i);
    expect(derivation.signals.map((x) => x.name)).not.toContain("eslintErrorDensity");
    expect(derivation.signals.map((x) => x.name)).not.toContain("eslintWarningDensity");
  });

  it("treats ESLint as extracted for javascript", async () => {
    const { result } = await analyzeStaticDetailed(JS, "javascript", "a.js", W);
    expect(signalOf(result.ecqs.audit!.iso25010, "eslintErrorDensity")).toMatchObject({ state: "ASSESSED", scored: true });
    expect(signalOf(result.ecqs.audit!.iso25010, "eslintErrorDensity").standIn).toBeUndefined();
  });

  it("marks a detector with no rules as failed to extract and not scored (php has no OWASP rules)", async () => {
    const { result } = await analyzeStaticDetailed(PHP, "php", "a.php", W);
    const s = signalOf(result.ecqs.audit!.iso25010, "owaspFindingsCount");
    expect(s).toMatchObject({ state: "FAILED_TO_EXTRACT", scored: false });
    expect(s.reason).toMatch(/no owasp rules for php/i);
  });

  it("marks the dependency signals not applicable when there is no manifest, and not scored", async () => {
    const { result } = await analyzeStaticDetailed(PY, "python", "a.py", W);
    const s = signalOf(result.ecqs.audit!.iso25010, "dependencyVulnHighCount");
    expect(s).toMatchObject({ state: "NOT_APPLICABLE", scored: false });
  });

  it("leaves Repo-Analysis-only signals out of the result", async () => {
    const { result } = await analyzeStaticDetailed(PY, "python", "a.py", W);
    expect(signalOf(result.ecqs.audit!.iso25010, "testToCodeRatio")).toBeUndefined();
  });

  it("reports the new static attributes, and says plainly when there was nothing to evaluate", async () => {
    const { result } = await analyzeStaticDetailed(JS, "javascript", "a.js", W);
    const c = result.ecqs.audit!.iso25010;
    expect(signalOf(c, "hardcodedEnvironmentCount")).toMatchObject({ state: "ASSESSED" });
    expect(signalOf(c, "accessibilityViolationCount")).toMatchObject({ state: "NOT_APPLICABLE", reason: "No web markup in this input" });
    expect(signalOf(c, "recoverabilityCoveragePercent")).toMatchObject({ state: "NOT_APPLICABLE" });
    expect(signalOf(c, "installabilityPinnedPercent")).toMatchObject({ state: "NOT_APPLICABLE" });
    expect(signalOf(c, "wallTimeMs")).toMatchObject({ state: "NOT_APPLICABLE" });
  });

  it("assesses accessibility for markup and recoverability for I/O code", async () => {
    const jsx = await analyzeStaticDetailed('export const A = () => <div><img src="a.png" /><input type="text" /></div>;\n', "jsx", "a.jsx", W);
    expect(jsx.result.signals.accessibilityViolationCount).toBe(2);
    expect(signalOf(jsx.result.ecqs.audit!.iso25010, "accessibilityViolationCount")).toMatchObject({ state: "ASSESSED" });
    const bare = await analyzeStaticDetailed("async function go() { return fetch('https://x.test/a'); }\n", "javascript", "io.js", W);
    expect(bare.result.signals.recoverabilityCoveragePercent).toBe(0);
    const guarded = await analyzeStaticDetailed("async function go() { try { return await fetch('https://x.test/a', { signal: AbortSignal.timeout(500) }); } finally { done(); } }\n", "javascript", "io.js", W);
    expect(guarded.result.signals.recoverabilityCoveragePercent).toBe(100);
  });

  it("shows the reliability pair as extracted but not in the ECQS total", async () => {
    const { result } = await analyzeStaticDetailed(JS, "javascript", "a.js", W);
    expect(signalOf(result.ecqs.audit!.iso25010, "errorHandlingCoveragePercent")).toMatchObject({ state: "ASSESSED", scored: false });
    const reliability = result.ecqs.audit!.iso25010!.characteristics.find((c) => c.id === "reliability")!;
    expect(reliability.status).toBe("ASSESSED");
  });

  it("states which part of the standard is out of reach rather than hiding it", async () => {
    const { result } = await analyzeStaticDetailed(JS, "javascript", "a.js", W);
    const t = result.ecqs.audit!.iso25010!.totals;
    expect(t.subCharacteristics).toBe(31);
    expect(t.assessed).toBeLessThan(t.implemented + 1);
    expect(t.outOfScope).toBe(13);
  });

  it("describes Performance as a maintainability attribute, not performance efficiency", async () => {
    const { result } = await analyzeStaticDetailed(JS, "javascript", "a.js", W);
    expect(result.ecqs.methodology.componentDescriptions.performance).toMatch(/not performance efficiency/);
  });
});
