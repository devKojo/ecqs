import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import express from "express";
import { weightProfilesRouter } from "./weight-profiles.routes";
import * as weightProfilesService from "./weight-profiles.service";
import { authHeaderFor } from "@modules/auth/test-auth-helper";

vi.mock("./weight-profiles.service", async () => {
  const actual = await vi.importActual<typeof import("./weight-profiles.service")>("./weight-profiles.service");
  return { ...actual, list: vi.fn(), create: vi.fn(), update: vi.fn(), remove: vi.fn(), setDefault: vi.fn() };
});

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/weight-profiles", weightProfilesRouter);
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

beforeEach(() => {
  vi.clearAllMocks();
});

const profile = {
  id: "11111111-1111-1111-1111-111111111111",
  name: "Balanced Default",
  description: "desc",
  weights: { ms: 0.25, ais: 0.2, ss: 0.2, ts: 0.15, ds: 0.1, ps: 0.1 },
  isDefault: true,
  createdAt: new Date().toISOString(),
};

describe("weight-profiles routes", () => {
  it("rejects every request that has no bearer token", async () => {
    const app = buildApp();
    const responses = await Promise.all([
      request(app).get("/api/weight-profiles"),
      request(app).post("/api/weight-profiles").send({ name: "x", weights: profile.weights }),
      request(app).patch(`/api/weight-profiles/${profile.id}`).send({ name: "x" }),
      request(app).put(`/api/weight-profiles/${profile.id}/default`),
      request(app).delete(`/api/weight-profiles/${profile.id}`),
    ]);
    expect(responses.map((r) => r.status)).toEqual([401, 401, 401, 401, 401]);
    expect(weightProfilesService.list).not.toHaveBeenCalled();
    expect(weightProfilesService.remove).not.toHaveBeenCalled();
  });

  it("GET / returns the authenticated user's profile list", async () => {
    vi.mocked(weightProfilesService.list).mockResolvedValue([profile]);
    const res = await request(buildApp()).get("/api/weight-profiles").set("Authorization", auth);
    expect(res.status).toBe(200);
    expect(res.body).toEqual([profile]);
    expect(weightProfilesService.list).toHaveBeenCalledWith(userId);
  });

  it("POST / creates a profile owned by the caller", async () => {
    vi.mocked(weightProfilesService.create).mockResolvedValue(profile);
    const res = await request(buildApp())
      .post("/api/weight-profiles")
      .set("Authorization", auth)
      .send({ name: "Balanced Default", weights: profile.weights });
    expect(res.status).toBe(201);
    expect(res.body).toEqual(profile);
    expect(weightProfilesService.create).toHaveBeenCalledWith(userId, expect.objectContaining({ name: "Balanced Default" }));
  });

  it("POST / rejects weights that don't sum to 1.0", async () => {
    const res = await request(buildApp())
      .post("/api/weight-profiles")
      .set("Authorization", auth)
      .send({ name: "Bad", weights: { ms: 0.5, ais: 0.5, ss: 0.5, ts: 0, ds: 0, ps: 0 } });
    expect(res.status).toBe(400);
  });

  it("PATCH /:id updates a profile", async () => {
    vi.mocked(weightProfilesService.update).mockResolvedValue({ ...profile, name: "Renamed" });
    const res = await request(buildApp()).patch(`/api/weight-profiles/${profile.id}`).set("Authorization", auth).send({ name: "Renamed" });
    expect(res.status).toBe(200);
    expect(res.body.name).toBe("Renamed");
    expect(weightProfilesService.update).toHaveBeenCalledWith(userId, profile.id, { name: "Renamed" });
  });

  it("PATCH /:id returns 404 when missing or owned by someone else", async () => {
    vi.mocked(weightProfilesService.update).mockRejectedValue(new weightProfilesService.WeightProfileNotFoundError());
    const res = await request(buildApp()).patch(`/api/weight-profiles/${profile.id}`).set("Authorization", auth).send({ name: "x" });
    expect(res.status).toBe(404);
  });

  it("DELETE /:id removes a profile", async () => {
    vi.mocked(weightProfilesService.remove).mockResolvedValue(undefined);
    const res = await request(buildApp()).delete(`/api/weight-profiles/${profile.id}`).set("Authorization", auth);
    expect(res.status).toBe(204);
    expect(weightProfilesService.remove).toHaveBeenCalledWith(userId, profile.id);
  });

  it("DELETE /:id returns 404 for a profile owned by someone else", async () => {
    vi.mocked(weightProfilesService.remove).mockRejectedValue(new weightProfilesService.WeightProfileNotFoundError());
    const res = await request(buildApp()).delete(`/api/weight-profiles/${profile.id}`).set("Authorization", auth);
    expect(res.status).toBe(404);
  });

  it("PUT /:id/default makes a profile the default", async () => {
    vi.mocked(weightProfilesService.setDefault).mockResolvedValue({ ...profile, isDefault: true });
    const res = await request(buildApp()).put(`/api/weight-profiles/${profile.id}/default`).set("Authorization", auth);
    expect(res.status).toBe(200);
    expect(res.body.isDefault).toBe(true);
    expect(weightProfilesService.setDefault).toHaveBeenCalledWith(userId, profile.id);
  });

  it("PUT /:id/default returns 404 when missing", async () => {
    vi.mocked(weightProfilesService.setDefault).mockRejectedValue(new weightProfilesService.WeightProfileNotFoundError());
    const res = await request(buildApp()).put(`/api/weight-profiles/${profile.id}/default`).set("Authorization", auth);
    expect(res.status).toBe(404);
  });

  it("DELETE /:id returns 409 for the default profile", async () => {
    vi.mocked(weightProfilesService.remove).mockRejectedValue(new weightProfilesService.DefaultProfileDeletionError());
    const res = await request(buildApp()).delete(`/api/weight-profiles/${profile.id}`).set("Authorization", auth);
    expect(res.status).toBe(409);
  });
});
