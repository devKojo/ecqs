import { describe, it, expect, vi, afterEach, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import express from "express";
import { submissionsRouter } from "./submissions.routes";
import * as submissionsService from "./submissions.service";
import * as projectAccess from "@modules/projects/project-access";
import { authHeaderFor } from "@modules/auth/test-auth-helper";

vi.mock("./submissions.service");
vi.mock("@modules/projects/project-access");

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/submissions", submissionsRouter);
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(400).json({ error: "ValidationError" });
  });
  return app;
}

const ownerId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const otherUserId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const projectId = "22222222-2222-2222-2222-222222222222";
let auth: string;
let otherAuth: string;

describe("submissions routes", () => {
  const originalFlag = process.env.REPO_ANALYSIS_ENABLED;

  beforeAll(() => {
    process.env.JWT_SECRET = "test-secret";
    auth = authHeaderFor(ownerId);
    otherAuth = authHeaderFor(otherUserId);
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(projectAccess.projectOwnerId).mockResolvedValue(ownerId);
    vi.mocked(projectAccess.submissionOwnerId).mockResolvedValue(ownerId);
  });

  afterEach(() => {
    if (originalFlag === undefined) delete process.env.REPO_ANALYSIS_ENABLED;
    else process.env.REPO_ANALYSIS_ENABLED = originalFlag;
  });

  it("rejects requests with no bearer token", async () => {
    const res = await request(buildApp()).get("/api/submissions").query({ projectId });
    expect(res.status).toBe(401);
  });

  it("POST /api/submissions returns 503 when Repo Analysis is disabled", async () => {
    process.env.REPO_ANALYSIS_ENABLED = "false";

    const res = await request(buildApp())
      .post("/api/submissions")
      .set("Authorization", auth)
      .send({ projectId, sourceUrl: "https://github.com/example/repo" });

    expect(res.status).toBe(503);
    expect(submissionsService.createSubmission).not.toHaveBeenCalled();
  });

  it("POST /api/submissions creates a submission for a project the caller owns", async () => {
    const dto = {
      id: "11111111-1111-1111-1111-111111111111",
      projectId,
      sourceUrl: "https://github.com/example/repo",
      createdAt: new Date().toISOString(),
      analysisId: "33333333-3333-3333-3333-333333333333",
      status: "QUEUED",
    };
    vi.mocked(submissionsService.createSubmission).mockResolvedValue(dto as never);

    const res = await request(buildApp())
      .post("/api/submissions")
      .set("Authorization", auth)
      .send({ projectId: dto.projectId, sourceUrl: dto.sourceUrl });

    expect(res.status).toBe(201);
    expect(res.body).toEqual(dto);
  });

  it("POST /api/submissions returns 404 for a project owned by someone else", async () => {
    vi.mocked(projectAccess.projectOwnerId).mockResolvedValue(ownerId);

    const res = await request(buildApp())
      .post("/api/submissions")
      .set("Authorization", otherAuth)
      .send({ projectId, sourceUrl: "https://github.com/example/repo" });

    expect(res.status).toBe(404);
    expect(submissionsService.createSubmission).not.toHaveBeenCalled();
  });

  it("POST /api/submissions rejects an invalid body", async () => {
    const res = await request(buildApp()).post("/api/submissions").set("Authorization", auth).send({ projectId: "not-a-uuid" });
    expect(res.status).toBe(400);
  });

  it("GET /api/submissions/:id returns 404 when missing", async () => {
    vi.mocked(projectAccess.submissionOwnerId).mockResolvedValue(null);

    const res = await request(buildApp()).get("/api/submissions/does-not-exist").set("Authorization", auth);
    expect(res.status).toBe(404);
  });

  it("GET /api/submissions/:id returns 404 for a submission owned by someone else", async () => {
    vi.mocked(projectAccess.submissionOwnerId).mockResolvedValue(ownerId);

    const res = await request(buildApp()).get("/api/submissions/some-id").set("Authorization", otherAuth);
    expect(res.status).toBe(404);
    expect(submissionsService.getSubmission).not.toHaveBeenCalled();
  });

  it("GET /api/submissions requires a projectId query param", async () => {
    const res = await request(buildApp()).get("/api/submissions").set("Authorization", auth);
    expect(res.status).toBe(400);
  });

  it("GET /api/submissions returns 404 for a projectId owned by someone else", async () => {
    vi.mocked(projectAccess.projectOwnerId).mockResolvedValue(ownerId);

    const res = await request(buildApp()).get("/api/submissions").query({ projectId }).set("Authorization", otherAuth);
    expect(res.status).toBe(404);
    expect(submissionsService.listSubmissionsByProject).not.toHaveBeenCalled();
  });

  it("GET /api/submissions lists submissions for a project the caller owns", async () => {
    vi.mocked(submissionsService.listSubmissionsByProject).mockResolvedValue([] as never);

    const res = await request(buildApp()).get("/api/submissions").query({ projectId }).set("Authorization", auth);
    expect(res.status).toBe(200);
  });
});
