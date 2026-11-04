import { beforeEach, beforeAll, describe, it, expect, vi } from "vitest";
import request from "supertest";
import express from "express";
import { workspaceRouter } from "./workspace.routes";
import * as workspaceService from "./workspace.service";
import * as workspaceHistoryService from "@modules/workspace-history/workspace-history.service";
import { UnsafeUrlError, FetchFailedError } from "@infra/net/safe-fetch";
import { authHeaderFor } from "@modules/auth/test-auth-helper";

vi.mock("./workspace.service");
vi.mock("@modules/workspace-history/workspace-history.service");

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/workspace", workspaceRouter);
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(400).json({ error: "ValidationError" });
  });
  return app;
}

let auth: string;

beforeAll(() => {
  process.env.JWT_SECRET = "test-secret";
  auth = authHeaderFor("88888888-8888-8888-8888-888888888888");
});

// The service module is auto-mocked, so the detailed analysis the controller now calls is supplied here. The derivation
// and evidence are empty on purpose: the trace cannot be built from them, which is the "a trace failure never fails a
// run" case.
function mockStatic(result: unknown) {
  vi.mocked(workspaceService.analyzeStaticDetailed).mockResolvedValue({ result, derivation: {}, evidence: {} } as never);
}

describe("workspace routes", () => {
  beforeEach(() => {
    vi.mocked(workspaceHistoryService.saveWorkspaceRun).mockResolvedValue({ id: "run-id" });
    vi.mocked(workspaceService.resolveWorkspaceWeightsDetailed).mockResolvedValue({
      weights: { ms: 0.25, ais: 0.2, ss: 0.2, ts: 0.15, ds: 0.1, ps: 0.1 },
      resolution: { source: "USER_DEFAULT" },
    });
  });

  it("rejects requests with no bearer token", async () => {
    const res = await request(buildApp()).get("/api/workspace/supported-languages");
    expect(res.status).toBe(401);
  });

  it("GET /supported-languages returns the supported language/manifest info", async () => {
    const info = {
      staticAnalysisLanguages: [{ key: "javascript", label: "JavaScript (.js, .jsx)" }],
      dependencyManifests: [{ ecosystem: "npm", filename: "package.json", label: "JavaScript / TypeScript" }],
      dynamicExecutionLanguages: ["javascript", "python"],
    };
    vi.mocked(workspaceService.getSupportedLanguages).mockReturnValue(info as never);

    const res = await request(buildApp()).get("/api/workspace/supported-languages").set("Authorization", auth);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(info);
  });

  it("POST /fetch-source returns the fetched content", async () => {
    vi.mocked(workspaceService.fetchSource).mockResolvedValue({ filename: "foo.js", content: "console.log(1)" });

    const res = await request(buildApp()).post("/api/workspace/fetch-source").set("Authorization", auth).send({ url: "https://example.com/foo.js" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ filename: "foo.js", content: "console.log(1)" });
  });

  it("POST /fetch-source returns 400 for an unsafe URL", async () => {
    vi.mocked(workspaceService.fetchSource).mockRejectedValue(new UnsafeUrlError("URL resolves to a private or reserved address"));

    const res = await request(buildApp())
      .post("/api/workspace/fetch-source")
      .set("Authorization", auth)
      .send({ url: "http://169.254.169.254/latest/meta-data" });
    expect(res.status).toBe(400);
  });

  it("POST /fetch-source returns 502 when the fetch fails", async () => {
    vi.mocked(workspaceService.fetchSource).mockRejectedValue(new FetchFailedError("Request failed with status 404"));

    const res = await request(buildApp())
      .post("/api/workspace/fetch-source")
      .set("Authorization", auth)
      .send({ url: "https://example.com/missing.js" });
    expect(res.status).toBe(502);
  });

  it("POST /static-analysis returns findings", async () => {
    const result = {
      supported: true,
      findings: [],
      security: { owaspFindings: [], secrets: [], dependencyVulnerabilities: [], apiHazards: [] },
      signals: {
        avgCyclomaticComplexity: 0,
        maxCyclomaticComplexity: 0,
        duplicationPercent: 0,
        avgFunctionLength: 0,
        docCoveragePercent: 100,
        errorHandlingCoveragePercent: 100,
        loggingCoveragePercent: 0,
      },
      ecqs: {
        score: 90,
        interpretation: "Excellent",
        methodology: {
          description: "",
          weights: {},
          benchmarks: [{ min: 85, label: "Excellent" }] as const,
          componentDescriptions: {},
          metricDescriptions: {},
        },
        breakdown: {},
      },
    };
    mockStatic(result);

    const res = await request(buildApp())
      .post("/api/workspace/static-analysis")
      .set("Authorization", auth)
      .send({ code: "let x=1;", language: "javascript" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      ...result,
      runId: "run-id",
      // The mocked analysis has no derivation, so no trace can be built. The run still succeeds and is saved without one.
      trace: null,
      audit: expect.objectContaining({ status: "DURABLE", traceId: expect.any(String), rootHash: null }),
    });
    expect(vi.mocked(workspaceHistoryService.saveWorkspaceRun).mock.calls[0]![0].trace).toBeNull();
    // The id handed to the insert is the one returned as the traceId (generated before the save).
    const saved = vi.mocked(workspaceHistoryService.saveWorkspaceRun).mock.calls[0]![0];
    expect(res.body.audit.traceId).toBe(saved.id);
  });

  it("POST /static-analysis marks the result NON_DURABLE when the save fails, and still returns the score", async () => {
    vi.mocked(workspaceHistoryService.saveWorkspaceRun).mockRejectedValue(new Error("db down"));
    mockStatic({
      ecqs: { score: 77, audit: { policyId: "LEGACY_CONSTANTS_V1", metricVersion: "1.2.0", scoreStatus: "INCOMPLETE", measuredScore: 80, measuredWeightShare: 0.65, scoreInterval: { low: 52, high: 87 }, dependencyChecks: { status: "NOT_APPLICABLE" } } },
    } as never);
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await request(buildApp())
      .post("/api/workspace/static-analysis")
      .set("Authorization", auth)
      .send({ code: "let x=1;", language: "javascript" });
    errSpy.mockRestore();

    expect(res.status).toBe(200);
    expect(res.body.runId).toBeNull();
    expect(res.body.ecqs.score).toBe(77);
    expect(res.body.audit).toMatchObject({ status: "NON_DURABLE", policyId: "LEGACY_CONSTANTS_V1", metricVersion: "1.2.0", scoreStatus: "INCOMPLETE", measuredWeightShare: 0.65 });
  });

  it("POST /static-analysis records how the weights were resolved, including a fallback", async () => {
    vi.mocked(workspaceService.resolveWorkspaceWeightsDetailed).mockResolvedValue({
      weights: { ms: 0.25, ais: 0.2, ss: 0.2, ts: 0.15, ds: 0.1, ps: 0.1 },
      resolution: { source: "FALLBACK_BALANCED", reason: "The weight profile could not be loaded" },
    });
    mockStatic({ ecqs: { score: 50, audit: { policyId: "LEGACY_CONSTANTS_V1" } } } as never);

    const res = await request(buildApp())
      .post("/api/workspace/static-analysis")
      .set("Authorization", auth)
      .send({ code: "let x=1;", language: "javascript" });

    expect(res.body.audit.weightResolution).toEqual({ source: "FALLBACK_BALANCED", reason: "The weight profile could not be loaded" });
    expect(res.body.ecqs.audit.weightResolution.source).toBe("FALLBACK_BALANCED");
  });

  it("POST /dynamic-analysis returns execution results", async () => {
    vi.mocked(workspaceService.analyzeDynamic).mockResolvedValue({
      supported: true,
      exitCode: 0,
      output: "hello",
      durationMs: 42,
      timedOut: false,
      supportedLanguages: ["javascript", "python"],
    });

    const res = await request(buildApp())
      .post("/api/workspace/dynamic-analysis")
      .set("Authorization", auth)
      .send({ code: "console.log('hi')", language: "javascript" });
    expect(res.status).toBe(200);
    expect(res.body.exitCode).toBe(0);
  });

  it("POST /refactor returns a suggestion", async () => {
    const suggestion = { suggestions: [{ issue: "bug", severity: "HIGH" as const, explanation: "why", before: "a", after: "b" }] };
    vi.mocked(workspaceService.generateSnippetRefactor).mockResolvedValue(suggestion);

    const res = await request(buildApp())
      .post("/api/workspace/refactor")
      .set("Authorization", auth)
      .send({ code: "let x=1;", language: "javascript", filename: "a.js" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ ...suggestion, runId: "run-id", trace: { kind: "refactor", saved: true } });
    // The trace is saved with the run, under the same id, and its root hash is the one returned.
    const saved = vi.mocked(workspaceHistoryService.saveWorkspaceRun).mock.calls.at(-1)![0];
    expect(saved.trace?.rootHash).toBe(res.body.trace.rootHash);
    expect(res.body.trace.traceId).toBe(saved.id);
  });

  it("POST /refactor returns a trace marked not saved when the save fails", async () => {
    vi.mocked(workspaceHistoryService.saveWorkspaceRun).mockRejectedValue(new Error("db down"));
    vi.mocked(workspaceService.generateSnippetRefactor).mockResolvedValue({ suggestions: [] });

    const res = await request(buildApp())
      .post("/api/workspace/refactor")
      .set("Authorization", auth)
      .send({ code: "let x=1;", language: "javascript", filename: "a.js" });
    expect(res.status).toBe(201);
    expect(res.body.runId).toBeNull();
    expect(res.body.trace.saved).toBe(false);
    expect(res.body.trace.nodes.at(-1).g).toBe("fail");
  });

  it("POST /compare returns a verdict", async () => {
    const verdict = {
      winner: "A",
      summary: "A is better",
      differences: ["x"],
      refactorQuality: { A: { score: 90 }, B: { score: 60 } },
      fullStaticResult: { A: { ecqs: { score: 90 } }, B: { ecqs: { score: 60 } } },
    };
    vi.mocked(workspaceService.compareSources).mockResolvedValue(verdict as never);

    const res = await request(buildApp())
      .post("/api/workspace/compare")
      .set("Authorization", auth)
      .send({
        sourceA: { code: "a", language: "javascript", filename: "a.js" },
        sourceB: { code: "b", language: "javascript", filename: "b.js" },
      });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      winner: "A",
      summary: "A is better",
      differences: ["x"],
      refactorQuality: { A: { score: 90 }, B: { score: 60 } },
      staticRunId: { A: "run-id", B: "run-id" },
      runId: "run-id",
      trace: null,
      audit: expect.objectContaining({ status: "DURABLE", traceId: expect.any(String) }),
    });
  });

  it("POST /static-analysis rejects an empty code body", async () => {
    const res = await request(buildApp())
      .post("/api/workspace/static-analysis")
      .set("Authorization", auth)
      .send({ code: "", language: "javascript" });
    expect(res.status).toBe(400);
  });
});
