import { describe, it, expect, vi } from "vitest";
import request from "supertest";
import express from "express";
import { analysisRouter } from "./analysis.routes";
import * as analysisService from "./analysis.service";

vi.mock("./analysis.service");

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/analyses", analysisRouter);
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(400).json({ error: "ValidationError" });
  });
  return app;
}

describe("analysis routes", () => {
  it("GET /api/analyses lists all analyses", async () => {
    const summaries = [
      {
        id: "11111111-1111-1111-1111-111111111111",
        submissionId: "22222222-2222-2222-2222-222222222222",
        status: "COMPLETED",
        createdAt: new Date().toISOString(),
        sourceUrl: "https://github.com/example/repo.git",
        projectId: "33333333-3333-3333-3333-333333333333",
        projectName: "Example Project",
        score: 92.5,
      },
    ];
    vi.mocked(analysisService.listAnalyses).mockResolvedValue(summaries as never);

    const res = await request(buildApp()).get("/api/analyses");
    expect(res.status).toBe(200);
    expect(res.body).toEqual(summaries);
  });

  it("GET /api/analyses/:id returns the analysis detail", async () => {
    const detail = {
      id: "11111111-1111-1111-1111-111111111111",
      submissionId: "22222222-2222-2222-2222-222222222222",
      status: "ANALYSIS_COMPLETE",
      createdAt: new Date().toISOString(),
      results: [{ id: "r1", kind: "ai", payload: { score: 85 } }],
      metrics: [{ id: "m1", name: "aiQualityScore", value: 85 }],
    };
    vi.mocked(analysisService.getAnalysisDetail).mockResolvedValue(detail as never);

    const res = await request(buildApp()).get(`/api/analyses/${detail.id}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(detail);
  });

  it("GET /api/analyses/:id returns 404 when missing", async () => {
    vi.mocked(analysisService.getAnalysisDetail).mockResolvedValue(null);

    const res = await request(buildApp()).get("/api/analyses/does-not-exist");
    expect(res.status).toBe(404);
  });

  it("POST /api/analyses/:id/refactor returns the suggestion", async () => {
    const result = {
      id: "r1",
      concern: "Undefined variable in benchmark",
      file: "benchmark/index.js",
      explanation: "The variable `num` is undefined; use the function parameter instead.",
      before: "if (typeof num === 'number')",
      after: "if (typeof val === 'number')",
    };
    vi.mocked(analysisService.generateRefactorSuggestion).mockResolvedValue(result as never);

    const res = await request(buildApp())
      .post("/api/analyses/11111111-1111-1111-1111-111111111111/refactor")
      .send({ concern: "Undefined variable in benchmark" });
    expect(res.status).toBe(201);
    expect(res.body).toEqual(result);
  });

  it("POST /api/analyses/:id/refactor rejects an empty concern", async () => {
    const res = await request(buildApp())
      .post("/api/analyses/11111111-1111-1111-1111-111111111111/refactor")
      .send({ concern: "" });
    expect(res.status).toBe(400);
  });

  it("POST /api/analyses/:id/refactor returns 404 when the analysis is missing", async () => {
    vi.mocked(analysisService.generateRefactorSuggestion).mockRejectedValue(
      new analysisService.AnalysisNotFoundError()
    );

    const res = await request(buildApp())
      .post("/api/analyses/does-not-exist/refactor")
      .send({ concern: "anything" });
    expect(res.status).toBe(404);
  });

  it("POST /api/analyses/:id/refactor returns 409 when the analysis isn't ready", async () => {
    vi.mocked(analysisService.generateRefactorSuggestion).mockRejectedValue(
      new analysisService.AnalysisNotReadyError()
    );

    const res = await request(buildApp())
      .post("/api/analyses/11111111-1111-1111-1111-111111111111/refactor")
      .send({ concern: "anything" });
    expect(res.status).toBe(409);
  });

  it("POST /api/analyses/:id/refactor returns 422 when the source can't be read", async () => {
    vi.mocked(analysisService.generateRefactorSuggestion).mockRejectedValue(
      new analysisService.SourceUnavailableError("CLONE_FAILED")
    );

    const res = await request(buildApp())
      .post("/api/analyses/11111111-1111-1111-1111-111111111111/refactor")
      .send({ concern: "anything" });
    expect(res.status).toBe(422);
  });
});
