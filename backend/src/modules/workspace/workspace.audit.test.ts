import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@infra/ai/code-review-chain", () => ({ compareSnippets: vi.fn(), refactorSnippet: vi.fn() }));
vi.mock("@infra/security/osv-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@infra/security/osv-client")>();
  return { ...actual, checkDependenciesWithStatus: vi.fn() };
});
vi.mock("@modules/weight-profiles/weight-profiles.service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@modules/weight-profiles/weight-profiles.service")>();
  return { ...actual, resolveWeights: vi.fn() };
});

import { checkDependenciesWithStatus } from "@infra/security/osv-client";
import { resolveWeights, WeightProfileNotFoundError } from "@modules/weight-profiles/weight-profiles.service";
import { WORKSPACE_METRIC_VERSION, WORKSPACE_POLICY_ID } from "@shared/pipeline-versions";
import { analyzeStatic, resolveWorkspaceWeightsDetailed } from "./workspace.service";

const BALANCED = { ms: 0.25, ais: 0.2, ss: 0.2, ts: 0.15, ds: 0.1, ps: 0.1 };
const CLEAN = "/** Adds. */\nfunction add(a, b) {\n  return a + b;\n}\n";
// One structural OWASP match (innerHTML assignment) so Security is below 100 and the change in its mean is visible.
const ONE_FINDING = "/** Renders. */\nfunction render(el, html) {\n  el.innerHTML = html;\n}\n";
const PKG = JSON.stringify({ dependencies: { lodash: "4.17.15" } });

describe("workspace audit block on a static result", () => {
  beforeEach(() => {
    vi.mocked(checkDependenciesWithStatus).mockReset();
    vi.mocked(checkDependenciesWithStatus).mockResolvedValue({ status: "ok", results: [] });
  });

  it("states the policy and metric version and that AIS and TS are defaulted", async () => {
    const { ecqs } = await analyzeStatic(CLEAN, "javascript", "a.js", BALANCED);
    expect(ecqs.audit).toMatchObject({
      metricVersion: WORKSPACE_METRIC_VERSION,
      policyId: WORKSPACE_POLICY_ID,
      scoreStatus: "INCOMPLETE",
      componentStatus: { architecturalIntegrity: "DEFAULTED", testing: "DEFAULTED", maintainability: "MEASURED", security: "MEASURED" },
    });
    expect(ecqs.audit!.measuredWeightShare).toBeCloseTo(0.65, 10);
    expect(ecqs.audit!.scoreInterval.high - ecqs.audit!.scoreInterval.low).toBeCloseTo(35, 10);
    expect(ecqs.score).toBeGreaterThanOrEqual(ecqs.audit!.scoreInterval.low - 1e-9);
    expect(ecqs.score).toBeLessThanOrEqual(ecqs.audit!.scoreInterval.high + 1e-9);
  });

  it("marks the dependency check NOT_APPLICABLE and leaves its signals out when there is no manifest", async () => {
    const { ecqs } = await analyzeStatic(CLEAN, "javascript", "a.js", BALANCED);
    expect(ecqs.audit!.dependencyChecks.status).toBe("NOT_APPLICABLE");
    expect(checkDependenciesWithStatus).not.toHaveBeenCalled();
    expect(ecqs.breakdown.dependencyVulnCriticalCount).toBeUndefined();
    expect(ecqs.breakdown.dependencyVulnHighCount).toBeUndefined();
    expect(ecqs.breakdown.dependencyVulnMediumCount).toBeUndefined();
  });

  it("marks the dependency check MEASURED and scores its signals when OSV answers", async () => {
    const { ecqs } = await analyzeStatic(PKG, "json", "package.json", BALANCED);
    expect(ecqs.audit!.dependencyChecks.status).toBe("MEASURED");
    expect(ecqs.breakdown.dependencyVulnHighCount).toBeDefined();
  });

  it("an OSV outage is FAILED with a reason, is not scored as clean, and does not fail the run", async () => {
    vi.mocked(checkDependenciesWithStatus).mockResolvedValue({ status: "failed", results: [], reason: "OSV.dev could not be reached" });
    const { ecqs, security } = await analyzeStatic(PKG, "json", "package.json", BALANCED);
    expect(ecqs.audit!.dependencyChecks).toEqual({ status: "FAILED", reason: "OSV.dev could not be reached" });
    expect(security.dependencyVulnerabilities).toEqual([]);
    expect(ecqs.breakdown.dependencyVulnHighCount).toBeUndefined();
    expect(typeof ecqs.score).toBe("number");
  });

  it("excluding the three dependency signals changes Security for a no-manifest snippet (spec 24.3)", async () => {
    const { ecqs } = await analyzeStatic(ONE_FINDING, "javascript", "a.js", BALANCED);
    // Security signals present: secrets 100, owasp 80, apiHazard 100. Mean over 3 = 93.33 (was 96.67 over 6 with 100s).
    expect(ecqs.breakdown.owaspFindingsCount!.value).toBe(1);
    expect(ecqs.breakdown.security!.value).toBeCloseTo(93.3333, 3);
  });

  it("a clean no-manifest snippet still scores Security 100", async () => {
    const { ecqs } = await analyzeStatic(CLEAN, "javascript", "a.js", BALANCED);
    expect(ecqs.breakdown.security!.value).toBeCloseTo(100, 10);
  });

  it("does not change the other components versus scoring with the signals as 100s", async () => {
    const { ecqs } = await analyzeStatic(CLEAN, "javascript", "a.js", BALANCED);
    expect(ecqs.breakdown.architecturalIntegrity!.value).toBe(100);
    expect(ecqs.breakdown.testing!.value).toBe(70);
  });
});

describe("resolveWorkspaceWeightsDetailed (spec 11.3)", () => {
  beforeEach(() => {
    vi.mocked(resolveWeights).mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("reports PROFILE_ID when an explicit profile resolves", async () => {
    vi.mocked(resolveWeights).mockResolvedValue(BALANCED);
    expect((await resolveWorkspaceWeightsDetailed("u", "p1")).resolution).toEqual({ source: "PROFILE_ID" });
  });

  it("reports USER_DEFAULT when no profile is given", async () => {
    vi.mocked(resolveWeights).mockResolvedValue(BALANCED);
    expect((await resolveWorkspaceWeightsDetailed("u")).resolution).toEqual({ source: "USER_DEFAULT" });
  });

  it("reports USER_DEFAULT with a reason when the selected profile no longer exists", async () => {
    vi.mocked(resolveWeights).mockRejectedValueOnce(new WeightProfileNotFoundError()).mockResolvedValueOnce(BALANCED);
    const { resolution } = await resolveWorkspaceWeightsDetailed("u", "gone");
    expect(resolution.source).toBe("USER_DEFAULT");
    expect(resolution.reason).toMatch(/not found/i);
  });

  it("reports FALLBACK_BALANCED with a reason when profiles cannot be loaded at all", async () => {
    vi.mocked(resolveWeights).mockRejectedValue(new Error("db down"));
    const { weights, resolution } = await resolveWorkspaceWeightsDetailed("u");
    expect(resolution.source).toBe("FALLBACK_BALANCED");
    expect(resolution.reason).toBeTruthy();
    expect(Object.values(weights).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
  });
});
