import { describe, it, expect, vi, afterEach } from "vitest";
import request from "supertest";
import express from "express";
import { submissionsRouter } from "./submissions.routes";
import * as submissionsService from "./submissions.service";

vi.mock("./submissions.service");

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/submissions", submissionsRouter);
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(400).json({ error: "ValidationError" });
  });
  return app;
}

describe("submissions routes", () => {
  const originalFlag = process.env.REPO_ANALYSIS_ENABLED;

  afterEach(() => {
    if (originalFlag === undefined) delete process.env.REPO_ANALYSIS_ENABLED;
    else process.env.REPO_ANALYSIS_ENABLED = originalFlag;
  });

  it("POST /api/submissions returns 503 when Repo Analysis is disabled", async () => {
    process.env.REPO_ANALYSIS_ENABLED = "false";

    const res = await request(buildApp())
      .post("/api/submissions")
      .send({ projectId: "22222222-2222-2222-2222-222222222222", sourceUrl: "https://github.com/example/repo" });

    expect(res.status).toBe(503);
    expect(submissionsService.createSubmission).not.toHaveBeenCalled();
  });

  it("POST /api/submissions creates a submission", async () => {
    const dto = {
      id: "11111111-1111-1111-1111-111111111111",
      projectId: "22222222-2222-2222-2222-222222222222",
      sourceUrl: "https://github.com/example/repo",
      createdAt: new Date().toISOString(),
      analysisId: "33333333-3333-3333-3333-333333333333",
      status: "QUEUED",
    };
    vi.mocked(submissionsService.createSubmission).mockResolvedValue(dto as never);

    const res = await request(buildApp())
      .post("/api/submissions")
      .send({ projectId: dto.projectId, sourceUrl: dto.sourceUrl });

    expect(res.status).toBe(201);
    expect(res.body).toEqual(dto);
  });

  it("POST /api/submissions rejects an invalid body", async () => {
    const res = await request(buildApp()).post("/api/submissions").send({ projectId: "not-a-uuid" });
    expect(res.status).toBe(400);
  });

  it("GET /api/submissions/:id returns 404 when missing", async () => {
    vi.mocked(submissionsService.getSubmission).mockResolvedValue(null);

    const res = await request(buildApp()).get("/api/submissions/does-not-exist");
    expect(res.status).toBe(404);
  });

  it("GET /api/submissions requires a projectId query param", async () => {
    const res = await request(buildApp()).get("/api/submissions");
    expect(res.status).toBe(400);
  });
});
