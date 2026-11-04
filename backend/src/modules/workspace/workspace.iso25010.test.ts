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

  it("says ESLint could not be extracted for python, and that a stand-in clean value was scored", async () => {
    const { result } = await analyzeStaticDetailed(PY, "python", "a.py", W);
    const s = signalOf(result.ecqs.audit!.iso25010, "eslintErrorDensity");
    expect(s).toMatchObject({ state: "FAILED_TO_EXTRACT", scored: true, scoredAs: 100, standIn: true });
    expect(s.reason).toMatch(/no rules for python/i);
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

  it("marks Repo-Analysis-only signals not applicable", async () => {
    const { result } = await analyzeStaticDetailed(PY, "python", "a.py", W);
    expect(signalOf(result.ecqs.audit!.iso25010, "testToCodeRatio")).toMatchObject({ state: "NOT_APPLICABLE", reason: "Repo Analysis only" });
  });

  it("shows the reliability pair as extracted but not in the ECQS total", async () => {
    const { result } = await analyzeStaticDetailed(JS, "javascript", "a.js", W);
    expect(signalOf(result.ecqs.audit!.iso25010, "errorHandlingCoveragePercent")).toMatchObject({ state: "ASSESSED", scored: false });
    const reliability = result.ecqs.audit!.iso25010!.characteristics.find((c) => c.id === "reliability")!;
    expect(reliability.status).toBe("ASSESSED_PARTIALLY");
  });

  it("states that most of the standard is out of reach rather than hiding it", async () => {
    const { result } = await analyzeStaticDetailed(JS, "javascript", "a.js", W);
    const t = result.ecqs.audit!.iso25010!.totals;
    expect(t.subCharacteristics).toBe(31);
    expect(t.assessed).toBeLessThan(t.implemented + 1);
    expect(t.outOfScope).toBeGreaterThan(t.implemented);
  });

  it("describes Performance as a maintainability attribute, not performance efficiency", async () => {
    const { result } = await analyzeStaticDetailed(JS, "javascript", "a.js", W);
    expect(result.ecqs.methodology.componentDescriptions.performance).toMatch(/not performance efficiency/);
  });
});
