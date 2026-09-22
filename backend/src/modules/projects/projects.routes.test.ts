import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import express from "express";
import { projectsRouter } from "./projects.routes";
import * as projectsService from "./projects.service";
import { authHeaderFor } from "@modules/auth/test-auth-helper";

vi.mock("./projects.service");

let auth: string;
let otherAuth: string;

beforeAll(() => {
  // Some import in this file's chain (Prisma client construction) loads the
  // real .env at module-collection time, which happens before this hook -
  // signing tokens here (after we've overridden JWT_SECRET) rather than at
  // module top-level keeps the sign/verify secret consistent.
  process.env.JWT_SECRET = "test-secret";
  auth = authHeaderFor(ownerId);
  otherAuth = authHeaderFor(otherUserId);
});

beforeEach(() => {
  vi.clearAllMocks();
});

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/projects", projectsRouter);
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(400).json({ error: "ValidationError" });
  });
  return app;
}

const ownerId = "22222222-2222-2222-2222-222222222222";
const otherUserId = "99999999-9999-9999-9999-999999999999";

const dto = {
  id: "11111111-1111-1111-1111-111111111111",
  name: "Demo Project",
  ownerId,
  createdAt: new Date().toISOString(),
};

describe("projects routes", () => {
  it("rejects requests with no bearer token", async () => {
    const res = await request(buildApp()).get("/api/projects");
    expect(res.status).toBe(401);
  });

  it("POST /api/projects creates a project owned by the authenticated user", async () => {
    vi.mocked(projectsService.createProject).mockResolvedValue(dto as never);

    const res = await request(buildApp()).post("/api/projects").set("Authorization", auth).send({ name: dto.name });

    expect(res.status).toBe(201);
    expect(res.body).toEqual(dto);
    expect(projectsService.createProject).toHaveBeenCalledWith({ name: dto.name }, ownerId);
  });

  it("POST /api/projects rejects an invalid body", async () => {
    const res = await request(buildApp()).post("/api/projects").set("Authorization", auth).send({ name: "" });
    expect(res.status).toBe(400);
  });

  it("GET /api/projects lists only the authenticated user's own projects", async () => {
    vi.mocked(projectsService.listProjectsByOwner).mockResolvedValue([dto] as never);

    const res = await request(buildApp()).get("/api/projects").set("Authorization", auth);

    expect(res.status).toBe(200);
    expect(projectsService.listProjectsByOwner).toHaveBeenCalledWith(ownerId);
  });

  it("GET /api/projects/:id returns 404 when missing", async () => {
    vi.mocked(projectsService.getProject).mockResolvedValue(null);

    const res = await request(buildApp()).get(`/api/projects/${dto.id}`).set("Authorization", auth);
    expect(res.status).toBe(404);
  });

  it("GET /api/projects/:id returns 404 when the project belongs to a different user", async () => {
    vi.mocked(projectsService.getProject).mockResolvedValue(dto as never);

    const res = await request(buildApp()).get(`/api/projects/${dto.id}`).set("Authorization", otherAuth);
    expect(res.status).toBe(404);
  });

  it("GET /api/projects/:id returns the project for its owner", async () => {
    vi.mocked(projectsService.getProject).mockResolvedValue(dto as never);

    const res = await request(buildApp()).get(`/api/projects/${dto.id}`).set("Authorization", auth);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(dto);
  });

  it("PATCH /api/projects/:id updates a project the caller owns", async () => {
    vi.mocked(projectsService.getProject).mockResolvedValue(dto as never);
    vi.mocked(projectsService.updateProject).mockResolvedValue({ ...dto, name: "Renamed" } as never);

    const res = await request(buildApp()).patch(`/api/projects/${dto.id}`).set("Authorization", auth).send({ name: "Renamed" });
    expect(res.status).toBe(200);
    expect(res.body.name).toBe("Renamed");
  });

  it("PATCH /api/projects/:id returns 404 for a project owned by someone else", async () => {
    vi.mocked(projectsService.getProject).mockResolvedValue(dto as never);

    const res = await request(buildApp()).patch(`/api/projects/${dto.id}`).set("Authorization", otherAuth).send({ name: "Renamed" });
    expect(res.status).toBe(404);
    expect(projectsService.updateProject).not.toHaveBeenCalled();
  });

  it("DELETE /api/projects/:id returns 204 on success for the owner", async () => {
    vi.mocked(projectsService.getProject).mockResolvedValue(dto as never);
    vi.mocked(projectsService.deleteProject).mockResolvedValue(true);

    const res = await request(buildApp()).delete(`/api/projects/${dto.id}`).set("Authorization", auth);
    expect(res.status).toBe(204);
  });

  it("DELETE /api/projects/:id returns 404 for a project owned by someone else", async () => {
    vi.mocked(projectsService.getProject).mockResolvedValue(dto as never);

    const res = await request(buildApp()).delete(`/api/projects/${dto.id}`).set("Authorization", otherAuth);
    expect(res.status).toBe(404);
    expect(projectsService.deleteProject).not.toHaveBeenCalled();
  });
});
