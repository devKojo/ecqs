import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import express from "express";
import { evaluationRouter } from "./evaluation.routes";
import * as evaluationService from "./evaluation.service";
import * as projectAccess from "@modules/projects/project-access";
import { authHeaderFor } from "@modules/auth/test-auth-helper";

vi.mock("./evaluation.service", async () => {
  const actual = await vi.importActual<typeof import("./evaluation.service")>("./evaluation.service");
  return {
    ...actual,
    evaluateAnalysis: vi.fn(),
    getLatestScore: vi.fn(),
    getRepoAnalysisResult: vi.fn(),
  };
});
vi.mock("@modules/projects/project-access");

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/evaluations", evaluationRouter);
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(400).json({ error: "ValidationError" });
  });
  return app;
}

const ownerId = "66666666-6666-6666-6666-666666666666";
const otherUserId = "77777777-7777-7777-7777-777777777777";
let auth: string;
let otherAuth: string;

beforeAll(() => {
  process.env.JWT_SECRET = "test-secret";
  auth = authHeaderFor(ownerId);
  otherAuth = authHeaderFor(otherUserId);
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(projectAccess.analysisOwnerId).mockResolvedValue(ownerId);
});

const dto = {
  evaluationId: "11111111-1111-1111-1111-111111111111",
  analysisId: "22222222-2222-2222-2222-222222222222",
  score: 87.5,
  breakdown: { complexity: { value: 90, weight: 1, contribution: 87.5 } },
  createdAt: new Date().toISOString(),
};

describe("evaluation routes", () => {
  it("rejects requests with no bearer token", async () => {
    const res = await request(buildApp()).get(`/api/evaluations/${dto.analysisId}`);
    expect(res.status).toBe(401);
  });

  it("POST /api/evaluations computes and returns a score for an analysis the caller owns", async () => {
    vi.mocked(evaluationService.evaluateAnalysis).mockResolvedValue(dto as never);

    const res = await request(buildApp()).post("/api/evaluations").set("Authorization", auth).send({ analysisId: dto.analysisId });
    expect(res.status).toBe(201);
    expect(res.body).toEqual(dto);
  });

  it("POST /api/evaluations returns 404 for an analysis owned by someone else", async () => {
    const res = await request(buildApp()).post("/api/evaluations").set("Authorization", otherAuth).send({ analysisId: dto.analysisId });
    expect(res.status).toBe(404);
    expect(evaluationService.evaluateAnalysis).not.toHaveBeenCalled();
  });

  it("POST /api/evaluations rejects an invalid body", async () => {
    const res = await request(buildApp()).post("/api/evaluations").set("Authorization", auth).send({ analysisId: "not-a-uuid" });
    expect(res.status).toBe(400);
  });

  it("POST /api/evaluations returns 404 when the analysis is missing", async () => {
    vi.mocked(evaluationService.evaluateAnalysis).mockRejectedValue(new evaluationService.AnalysisNotFoundError());

    const res = await request(buildApp()).post("/api/evaluations").set("Authorization", auth).send({ analysisId: dto.analysisId });
    expect(res.status).toBe(404);
  });

  it("POST /api/evaluations returns 409 when the analysis isn't ready", async () => {
    vi.mocked(evaluationService.evaluateAnalysis).mockRejectedValue(new evaluationService.AnalysisNotReadyError());

    const res = await request(buildApp()).post("/api/evaluations").set("Authorization", auth).send({ analysisId: dto.analysisId });
    expect(res.status).toBe(409);
  });

  it("POST /api/evaluations returns 422 when there are no metrics", async () => {
    vi.mocked(evaluationService.evaluateAnalysis).mockRejectedValue(new evaluationService.NoMetricsError());

    const res = await request(buildApp()).post("/api/evaluations").set("Authorization", auth).send({ analysisId: dto.analysisId });
    expect(res.status).toBe(422);
  });

  it("GET /api/evaluations/:analysisId returns the latest score for its owner", async () => {
    vi.mocked(evaluationService.getLatestScore).mockResolvedValue(dto as never);

    const res = await request(buildApp()).get(`/api/evaluations/${dto.analysisId}`).set("Authorization", auth);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(dto);
  });

  it("GET /api/evaluations/:analysisId returns 404 when none exists", async () => {
    vi.mocked(evaluationService.getLatestScore).mockResolvedValue(null);

    const res = await request(buildApp()).get(`/api/evaluations/${dto.analysisId}`).set("Authorization", auth);
    expect(res.status).toBe(404);
  });

  it("GET /api/evaluations/:analysisId returns 404 for an analysis owned by someone else", async () => {
    vi.mocked(evaluationService.getLatestScore).mockResolvedValue(dto as never);

    const res = await request(buildApp()).get(`/api/evaluations/${dto.analysisId}`).set("Authorization", otherAuth);
    expect(res.status).toBe(404);
    expect(evaluationService.getLatestScore).not.toHaveBeenCalled();
  });

  it("GET /api/evaluations/:analysisId/result returns 404 for an analysis owned by someone else", async () => {
    const res = await request(buildApp()).get(`/api/evaluations/${dto.analysisId}/result`).set("Authorization", otherAuth);
    expect(res.status).toBe(404);
    expect(evaluationService.getRepoAnalysisResult).not.toHaveBeenCalled();
  });
});
