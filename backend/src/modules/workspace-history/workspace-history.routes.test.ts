import { describe, it, expect, vi } from "vitest";
import request from "supertest";
import express from "express";
import { workspaceHistoryRouter } from "./workspace-history.routes";
import * as workspaceHistoryService from "./workspace-history.service";

vi.mock("./workspace-history.service");

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/workspace-history", workspaceHistoryRouter);
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(400).json({ error: "ValidationError" });
  });
  return app;
}

describe("workspace-history routes", () => {
  it("GET / lists runs, newest first", async () => {
    const runs = [
      { id: "r2", kind: "static" as const, sourceAFilename: "b.js", sourceBFilename: null, createdAt: "2026-01-02T00:00:00.000Z" },
      { id: "r1", kind: "compare" as const, sourceAFilename: "a.js", sourceBFilename: "b.js", createdAt: "2026-01-01T00:00:00.000Z" },
    ];
    vi.mocked(workspaceHistoryService.listWorkspaceRuns).mockResolvedValue(runs);

    const res = await request(buildApp()).get("/api/workspace-history");
    expect(res.status).toBe(200);
    expect(res.body).toEqual(runs);
  });

  it("GET / passes the kind filter through", async () => {
    vi.mocked(workspaceHistoryService.listWorkspaceRuns).mockResolvedValue([]);

    await request(buildApp()).get("/api/workspace-history?kind=compare&limit=5");

    expect(workspaceHistoryService.listWorkspaceRuns).toHaveBeenCalledWith({ kind: "compare", limit: 5 });
  });

  it("GET / rejects an invalid kind", async () => {
    const res = await request(buildApp()).get("/api/workspace-history?kind=bogus");
    expect(res.status).toBe(400);
  });

  it("GET /:id returns the run", async () => {
    const run = { id: "r1", kind: "static" as const, sourceA: { filename: "a.js", language: "javascript", code: "x" }, sourceB: null, result: {}, createdAt: "2026-01-01T00:00:00.000Z" };
    vi.mocked(workspaceHistoryService.getWorkspaceRun).mockResolvedValue(run);

    const res = await request(buildApp()).get("/api/workspace-history/r1");
    expect(res.status).toBe(200);
    expect(res.body).toEqual(run);
  });

  it("GET /:id returns 404 when the run does not exist", async () => {
    vi.mocked(workspaceHistoryService.getWorkspaceRun).mockResolvedValue(null);

    const res = await request(buildApp()).get("/api/workspace-history/missing");
    expect(res.status).toBe(404);
  });
});
