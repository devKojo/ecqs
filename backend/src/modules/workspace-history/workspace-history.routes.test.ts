import { describe, it, expect, vi, beforeAll } from "vitest";
import request from "supertest";
import express from "express";
import { workspaceHistoryRouter } from "./workspace-history.routes";
import * as workspaceHistoryService from "./workspace-history.service";
import { buildRefactorTrace } from "@modules/traceability/trace-builder";
import { authHeaderFor } from "@modules/auth/test-auth-helper";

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

const userId = "cccccccc-cccc-cccc-cccc-cccccccccccc";
let auth: string;

beforeAll(() => {
  process.env.JWT_SECRET = "test-secret";
  auth = authHeaderFor(userId);
});

describe("workspace-history routes", () => {
  it("rejects requests with no bearer token", async () => {
    const res = await request(buildApp()).get("/api/workspace-history");
    expect(res.status).toBe(401);
  });

  it("GET / lists only the authenticated user's own runs, newest first", async () => {
    const runs = [
      { id: "r2", kind: "static" as const, sourceAFilename: "b.js", sourceBFilename: null, createdAt: "2026-01-02T00:00:00.000Z", deletedAt: null },
      { id: "r1", kind: "compare" as const, sourceAFilename: "a.js", sourceBFilename: "b.js", createdAt: "2026-01-01T00:00:00.000Z", deletedAt: null },
    ];
    vi.mocked(workspaceHistoryService.listWorkspaceRuns).mockResolvedValue(runs);

    const res = await request(buildApp()).get("/api/workspace-history").set("Authorization", auth);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(runs);
    expect(workspaceHistoryService.listWorkspaceRuns).toHaveBeenCalledWith({ userId });
  });

  it("GET / passes the kind filter through alongside the authenticated user", async () => {
    vi.mocked(workspaceHistoryService.listWorkspaceRuns).mockResolvedValue([]);

    await request(buildApp()).get("/api/workspace-history?kind=compare&limit=5").set("Authorization", auth);

    expect(workspaceHistoryService.listWorkspaceRuns).toHaveBeenCalledWith({ kind: "compare", limit: 5, userId });
  });

  it("GET / passes the paging offset through", async () => {
    vi.mocked(workspaceHistoryService.listWorkspaceRuns).mockResolvedValue([]);

    await request(buildApp()).get("/api/workspace-history?limit=50&offset=50").set("Authorization", auth);

    expect(workspaceHistoryService.listWorkspaceRuns).toHaveBeenCalledWith({ limit: 50, offset: 50, userId });
  });

  describe("GET /page", () => {
    const pageResult = { items: [], total: 137, page: 2, pageSize: 25, totalPages: 6 };

    it("returns a page with the total count, defaulting to page 1 of 25", async () => {
      vi.mocked(workspaceHistoryService.listWorkspaceRunsPage).mockResolvedValue({ ...pageResult, page: 1 });

      const res = await request(buildApp()).get("/api/workspace-history/page").set("Authorization", auth);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ ...pageResult, page: 1 });
      expect(workspaceHistoryService.listWorkspaceRunsPage).toHaveBeenCalledWith({ page: 1, pageSize: 25, userId });
    });

    it("passes page, page size and filters through for the authenticated user only", async () => {
      vi.mocked(workspaceHistoryService.listWorkspaceRunsPage).mockResolvedValue(pageResult);

      await request(buildApp()).get("/api/workspace-history/page?page=2&pageSize=50&kind=static&deleted=true").set("Authorization", auth);

      expect(workspaceHistoryService.listWorkspaceRunsPage).toHaveBeenCalledWith({ page: 2, pageSize: 50, kind: "static", deleted: true, userId });
    });

    it.each([["page=0"], ["page=-1"], ["page=abc"], ["pageSize=7"], ["pageSize=1000"], ["kind=nope"]])("rejects %s", async (query) => {
      const res = await request(buildApp()).get(`/api/workspace-history/page?${query}`).set("Authorization", auth);
      expect(res.status).toBe(400);
    });

    it("requires a bearer token", async () => {
      const res = await request(buildApp()).get("/api/workspace-history/page");
      expect(res.status).toBe(401);
    });

    it("is not mistaken for a run id", async () => {
      vi.mocked(workspaceHistoryService.listWorkspaceRunsPage).mockResolvedValue(pageResult);
      await request(buildApp()).get("/api/workspace-history/page").set("Authorization", auth);
      expect(workspaceHistoryService.getWorkspaceRun).not.toHaveBeenCalled();
    });
  });

  it("GET / rejects a negative offset", async () => {
    const res = await request(buildApp()).get("/api/workspace-history?offset=-1").set("Authorization", auth);
    expect(res.status).toBe(400);
  });

  it("GET / rejects an invalid kind", async () => {
    const res = await request(buildApp()).get("/api/workspace-history?kind=bogus").set("Authorization", auth);
    expect(res.status).toBe(400);
  });

  it("GET /analytics returns the caller's aggregate, not a run lookup", async () => {
    const analytics = {
      totalRuns: 3,
      byKind: { static: 2, dynamic: 0, compare: 1, refactor: 0 },
      scored: 2,
      avgScore: 80,
      bestScore: 90,
      latestScore: 90,
      previousScore: 70,
      bestRunId: "run-best",
      latestRunId: "run-latest",
      previousRunId: "run-previous",
      trend: [],
      activity: [],
    };
    vi.mocked(workspaceHistoryService.getWorkspaceAnalytics).mockResolvedValue(analytics);

    const res = await request(buildApp()).get("/api/workspace-history/analytics").set("Authorization", auth);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(analytics);
    expect(workspaceHistoryService.getWorkspaceAnalytics).toHaveBeenCalledWith(userId);
    expect(workspaceHistoryService.getWorkspaceRun).not.toHaveBeenCalled();
  });

  it("GET /:id returns the run for its owner", async () => {
    const run = { id: "r1", kind: "static" as const, sourceA: { filename: "a.js", language: "javascript", code: "x" }, sourceB: null, result: {}, trace: null, createdAt: "2026-01-01T00:00:00.000Z" };
    vi.mocked(workspaceHistoryService.getWorkspaceRun).mockResolvedValue(run);

    const res = await request(buildApp()).get("/api/workspace-history/r1").set("Authorization", auth);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(run);
  });

  it("GET /:id returns 404 when the run does not exist or isn't owned by the caller", async () => {
    vi.mocked(workspaceHistoryService.getWorkspaceRun).mockResolvedValue(null);

    const res = await request(buildApp()).get("/api/workspace-history/missing").set("Authorization", auth);
    expect(res.status).toBe(404);
  });

  it("DELETE /:id removes the run for its owner", async () => {
    vi.mocked(workspaceHistoryService.deleteWorkspaceRun).mockResolvedValue(true);

    const res = await request(buildApp()).delete("/api/workspace-history/r1").set("Authorization", auth);
    expect(res.status).toBe(204);
    expect(workspaceHistoryService.deleteWorkspaceRun).toHaveBeenCalledWith("r1", userId);
  });

  it("DELETE /:id returns 404 when the run does not exist or isn't owned by the caller", async () => {
    vi.mocked(workspaceHistoryService.deleteWorkspaceRun).mockResolvedValue(false);

    const res = await request(buildApp()).delete("/api/workspace-history/missing").set("Authorization", auth);
    expect(res.status).toBe(404);
  });

  it("GET /?deleted=true lists the user's recoverable (soft-deleted) runs", async () => {
    vi.mocked(workspaceHistoryService.listWorkspaceRuns).mockResolvedValue([]);

    await request(buildApp()).get("/api/workspace-history?deleted=true").set("Authorization", auth);

    expect(workspaceHistoryService.listWorkspaceRuns).toHaveBeenCalledWith({ deleted: true, userId });
  });

  it("POST /:id/restore brings a deleted run back for its owner", async () => {
    vi.mocked(workspaceHistoryService.restoreWorkspaceRun).mockResolvedValue(true);

    const res = await request(buildApp()).post("/api/workspace-history/r1/restore").set("Authorization", auth);
    expect(res.status).toBe(204);
    expect(workspaceHistoryService.restoreWorkspaceRun).toHaveBeenCalledWith("r1", userId);
  });

  it("POST /:id/restore returns 404 for an unknown or foreign run", async () => {
    vi.mocked(workspaceHistoryService.restoreWorkspaceRun).mockResolvedValue(false);

    const res = await request(buildApp()).post("/api/workspace-history/missing/restore").set("Authorization", auth);
    expect(res.status).toBe(404);
  });

  it("DELETE /:id/permanent purges a trashed run", async () => {
    vi.mocked(workspaceHistoryService.purgeWorkspaceRun).mockResolvedValue(true);

    const res = await request(buildApp()).delete("/api/workspace-history/r1/permanent").set("Authorization", auth);
    expect(res.status).toBe(204);
  });

  describe("trace endpoints", () => {
    const source = { filename: "a.py", language: "python", code: "def a():\n    return 1\n" };
    const run = (trace: unknown) => ({ id: "r1", kind: "refactor" as const, sourceA: source, sourceB: null, result: {}, trace: trace as never, createdAt: "2026-01-01T00:00:00.000Z" });
    const savedTrace = () => buildRefactorTrace({ traceId: "aaaaaa-bbbb", source, suggestions: [{ before: "return 1" }], saved: true });

    it("GET /:id/trace returns the stored trace for its owner", async () => {
      const trace = savedTrace();
      vi.mocked(workspaceHistoryService.getWorkspaceRun).mockResolvedValue(run(trace));
      const res = await request(buildApp()).get("/api/workspace-history/r1/trace").set("Authorization", auth);
      expect(res.status).toBe(200);
      expect(res.body.rootHash).toBe(trace.rootHash);
      expect(workspaceHistoryService.getWorkspaceRun).toHaveBeenCalledWith("r1", userId);
    });

    it("GET /:id/trace says a run created before tracing has no trace, and does not rebuild one", async () => {
      vi.mocked(workspaceHistoryService.getWorkspaceRun).mockResolvedValue(run(null));
      const res = await request(buildApp()).get("/api/workspace-history/r1/trace").set("Authorization", auth);
      expect(res.status).toBe(404);
      expect(res.body.code).toBe("NoTrace");
    });

    it("GET /:id/trace is 404 for another user's run", async () => {
      vi.mocked(workspaceHistoryService.getWorkspaceRun).mockResolvedValue(null);
      const res = await request(buildApp()).get("/api/workspace-history/other/trace").set("Authorization", auth);
      expect(res.status).toBe(404);
    });

    it("POST /:id/trace/verify recomputes the stored trace", async () => {
      vi.mocked(workspaceHistoryService.getWorkspaceRun).mockResolvedValue(run(savedTrace()));
      const res = await request(buildApp()).post("/api/workspace-history/r1/trace/verify").set("Authorization", auth);
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.checks.map((c: { id: string }) => c.id)).toEqual(["v-05", "v-07"]);
    });

    it("POST /:id/trace/verify reports a tampered trace as failed", async () => {
      const trace = savedTrace();
      trace.events[1]!.detail = "edited";
      vi.mocked(workspaceHistoryService.getWorkspaceRun).mockResolvedValue(run(trace));
      const res = await request(buildApp()).post("/api/workspace-history/r1/trace/verify").set("Authorization", auth);
      expect(res.body.ok).toBe(false);
      expect(res.body.checks.find((c: { id: string }) => c.id === "v-05").pass).toBe(false);
    });

    it("GET /:id/trace/export returns a proof with no source text", async () => {
      vi.mocked(workspaceHistoryService.getWorkspaceRun).mockResolvedValue(run(savedTrace()));
      const res = await request(buildApp()).get("/api/workspace-history/r1/trace/export").set("Authorization", auth);
      expect(res.status).toBe(200);
      expect(res.headers["content-disposition"]).toMatch(/attachment; filename="ecqs-trace-/);
      expect(res.body.schema).toBe("ecqs.trace.proof/1");
      expect(JSON.stringify(res.body)).not.toContain("return 1");
    });

    it("GET /:id/trace/export is refused with 409 when the run was not saved", async () => {
      const unsaved = buildRefactorTrace({ traceId: "aaaaaa-bbbb", source, suggestions: [], saved: false });
      vi.mocked(workspaceHistoryService.getWorkspaceRun).mockResolvedValue(run(unsaved));
      const res = await request(buildApp()).get("/api/workspace-history/r1/trace/export").set("Authorization", auth);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("ExportRefused");
    });

    it("GET /:id/trace/export is refused with 409 when integrity fails", async () => {
      const trace = savedTrace();
      trace.events[0]!.detail = "edited";
      vi.mocked(workspaceHistoryService.getWorkspaceRun).mockResolvedValue(run(trace));
      const res = await request(buildApp()).get("/api/workspace-history/r1/trace/export").set("Authorization", auth);
      expect(res.status).toBe(409);
    });
  });
});