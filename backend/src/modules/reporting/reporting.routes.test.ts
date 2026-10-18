import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import express from "express";
import { reportingRouter } from "./reporting.routes";
import * as reportingService from "./reporting.service";
import * as projectAccess from "@modules/projects/project-access";
import { authHeaderFor } from "@modules/auth/test-auth-helper";

vi.mock("./reporting.service", async () => {
  const actual = await vi.importActual<typeof import("./reporting.service")>("./reporting.service");
  return {
    ...actual,
    generateReport: vi.fn(),
    getReport: vi.fn(),
  };
});
vi.mock("@modules/projects/project-access");

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/reports", reportingRouter);
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(500).json({ error: "InternalServerError" });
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

const analysisId = "22222222-2222-2222-2222-222222222222";
const reportDto = { id: "33333333-3333-3333-3333-333333333333", analysisId, s3Key: `reports/${analysisId}/33333333-3333-3333-3333-333333333333.json` };

describe("reporting routes", () => {
  it("rejects requests with no bearer token", async () => {
    const post = await request(buildApp()).post(`/api/reports/${analysisId}`);
    const get = await request(buildApp()).get(`/api/reports/${analysisId}`);
    expect(post.status).toBe(401);
    expect(get.status).toBe(401);
    expect(reportingService.generateReport).not.toHaveBeenCalled();
  });

  it("POST /api/reports/:analysisId generates a report", async () => {
    vi.mocked(reportingService.generateReport).mockResolvedValue(reportDto as never);

    const res = await request(buildApp()).post(`/api/reports/${analysisId}`).set("Authorization", auth);
    expect(res.status).toBe(201);
    expect(res.body).toEqual(reportDto);
  });

  it("POST /api/reports/:analysisId returns 404 for an analysis owned by someone else", async () => {
    const res = await request(buildApp()).post(`/api/reports/${analysisId}`).set("Authorization", otherAuth);
    expect(res.status).toBe(404);
    expect(reportingService.generateReport).not.toHaveBeenCalled();
  });

  it("POST /api/reports/:analysisId returns 404 when the analysis is missing", async () => {
    vi.mocked(reportingService.generateReport).mockRejectedValue(new reportingService.AnalysisNotFoundError());

    const res = await request(buildApp()).post(`/api/reports/${analysisId}`).set("Authorization", auth);
    expect(res.status).toBe(404);
  });

  it("POST /api/reports/:analysisId returns 409 when the analysis isn't complete", async () => {
    vi.mocked(reportingService.generateReport).mockRejectedValue(new reportingService.AnalysisNotReadyError());

    const res = await request(buildApp()).post(`/api/reports/${analysisId}`).set("Authorization", auth);
    expect(res.status).toBe(409);
  });

  it("POST /api/reports/:analysisId returns 422 when there is no score yet", async () => {
    vi.mocked(reportingService.generateReport).mockRejectedValue(new reportingService.ScoreNotFoundError());

    const res = await request(buildApp()).post(`/api/reports/${analysisId}`).set("Authorization", auth);
    expect(res.status).toBe(422);
  });

  it("GET /api/reports/:analysisId returns the report with a download url", async () => {
    vi.mocked(reportingService.getReport).mockResolvedValue({ ...reportDto, downloadUrl: "https://example-bucket/signed" } as never);

    const res = await request(buildApp()).get(`/api/reports/${analysisId}`).set("Authorization", auth);
    expect(res.status).toBe(200);
    expect(res.body.downloadUrl).toBe("https://example-bucket/signed");
  });

  it("GET /api/reports/:analysisId returns 404 for an analysis owned by someone else", async () => {
    vi.mocked(reportingService.getReport).mockResolvedValue({ ...reportDto, downloadUrl: "https://example-bucket/signed" } as never);

    const res = await request(buildApp()).get(`/api/reports/${analysisId}`).set("Authorization", otherAuth);
    expect(res.status).toBe(404);
    expect(res.body).not.toHaveProperty("downloadUrl");
    expect(reportingService.getReport).not.toHaveBeenCalled();
  });

  it("GET /api/reports/:analysisId returns 404 when none exists", async () => {
    vi.mocked(reportingService.getReport).mockResolvedValue(null);

    const res = await request(buildApp()).get(`/api/reports/${analysisId}`).set("Authorization", auth);
    expect(res.status).toBe(404);
  });
});
