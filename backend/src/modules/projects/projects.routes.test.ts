import { describe, it, expect, vi } from "vitest";
import request from "supertest";
import express from "express";
import { projectsRouter } from "./projects.routes";
import * as projectsService from "./projects.service";

vi.mock("./projects.service");

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/projects", projectsRouter);
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(400).json({ error: "ValidationError" });
  });
  return app;
}

const dto = {
  id: "11111111-1111-1111-1111-111111111111",
  name: "Demo Project",
  ownerId: "22222222-2222-2222-2222-222222222222",
  createdAt: new Date().toISOString(),
};

describe("projects routes", () => {
  it("POST /api/projects creates a project", async () => {
    vi.mocked(projectsService.createProject).mockResolvedValue(dto as never);

    const res = await request(buildApp())
      .post("/api/projects")
      .send({ name: dto.name, ownerId: dto.ownerId });

    expect(res.status).toBe(201);
    expect(res.body).toEqual(dto);
  });

  it("POST /api/projects rejects an invalid body", async () => {
    const res = await request(buildApp()).post("/api/projects").send({ ownerId: "not-a-uuid" });
    expect(res.status).toBe(400);
  });

  it("GET /api/projects/:id returns 404 when missing", async () => {
    vi.mocked(projectsService.getProject).mockResolvedValue(null);

    const res = await request(buildApp()).get("/api/projects/does-not-exist");
    expect(res.status).toBe(404);
  });

  it("GET /api/projects requires an ownerId query param", async () => {
    const res = await request(buildApp()).get("/api/projects");
    expect(res.status).toBe(400);
  });

  it("PATCH /api/projects/:id updates a project", async () => {
    vi.mocked(projectsService.updateProject).mockResolvedValue({ ...dto, name: "Renamed" } as never);

    const res = await request(buildApp()).patch(`/api/projects/${dto.id}`).send({ name: "Renamed" });
    expect(res.status).toBe(200);
    expect(res.body.name).toBe("Renamed");
  });

  it("DELETE /api/projects/:id returns 204 on success", async () => {
    vi.mocked(projectsService.deleteProject).mockResolvedValue(true);

    const res = await request(buildApp()).delete(`/api/projects/${dto.id}`);
    expect(res.status).toBe(204);
  });

  it("DELETE /api/projects/:id returns 404 when missing", async () => {
    vi.mocked(projectsService.deleteProject).mockResolvedValue(false);

    const res = await request(buildApp()).delete(`/api/projects/${dto.id}`);
    expect(res.status).toBe(404);
  });
});
