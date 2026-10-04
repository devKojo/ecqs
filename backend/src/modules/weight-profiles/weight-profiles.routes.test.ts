import { describe, it, expect, vi } from "vitest";
import request from "supertest";
import express from "express";
import { weightProfilesRouter } from "./weight-profiles.routes";
import * as weightProfilesService from "./weight-profiles.service";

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

const profile = {
  id: "11111111-1111-1111-1111-111111111111",
  name: "Balanced Default",
  description: "desc",
  weights: { ms: 0.25, ais: 0.2, ss: 0.2, ts: 0.15, ds: 0.1, ps: 0.1 },
  isDefault: true,
  createdAt: new Date().toISOString(),
};

describe("weight-profiles routes", () => {
  it("GET / returns the profile list", async () => {
    vi.mocked(weightProfilesService.list).mockResolvedValue([profile]);
    const res = await request(buildApp()).get("/api/weight-profiles");
    expect(res.status).toBe(200);
    expect(res.body).toEqual([profile]);
  });

  it("POST / creates a profile", async () => {
    vi.mocked(weightProfilesService.create).mockResolvedValue(profile);
    const res = await request(buildApp())
      .post("/api/weight-profiles")
      .send({ name: "Balanced Default", weights: profile.weights });
    expect(res.status).toBe(201);
    expect(res.body).toEqual(profile);
  });

  it("POST / rejects weights that don't sum to 1.0", async () => {
    const res = await request(buildApp())
      .post("/api/weight-profiles")
      .send({ name: "Bad", weights: { ms: 0.5, ais: 0.5, ss: 0.5, ts: 0, ds: 0, ps: 0 } });
    expect(res.status).toBe(400);
  });

  it("PATCH /:id updates a profile", async () => {
    vi.mocked(weightProfilesService.update).mockResolvedValue({ ...profile, name: "Renamed" });
    const res = await request(buildApp()).patch(`/api/weight-profiles/${profile.id}`).send({ name: "Renamed" });
    expect(res.status).toBe(200);
    expect(res.body.name).toBe("Renamed");
  });

  it("PATCH /:id returns 404 when missing", async () => {
    vi.mocked(weightProfilesService.update).mockRejectedValue(new weightProfilesService.WeightProfileNotFoundError());
    const res = await request(buildApp()).patch(`/api/weight-profiles/${profile.id}`).send({ name: "x" });
    expect(res.status).toBe(404);
  });

  it("DELETE /:id removes a profile", async () => {
    vi.mocked(weightProfilesService.remove).mockResolvedValue(undefined);
    const res = await request(buildApp()).delete(`/api/weight-profiles/${profile.id}`);
    expect(res.status).toBe(204);
  });

  it("PUT /:id/default makes a profile the default", async () => {
    vi.mocked(weightProfilesService.setDefault).mockResolvedValue({ ...profile, isDefault: true });
    const res = await request(buildApp()).put(`/api/weight-profiles/${profile.id}/default`);
    expect(res.status).toBe(200);
    expect(res.body.isDefault).toBe(true);
  });

  it("PUT /:id/default returns 404 when missing", async () => {
    vi.mocked(weightProfilesService.setDefault).mockRejectedValue(new weightProfilesService.WeightProfileNotFoundError());
    const res = await request(buildApp()).put(`/api/weight-profiles/${profile.id}/default`);
    expect(res.status).toBe(404);
  });

  it("DELETE /:id returns 409 for the default profile", async () => {
    vi.mocked(weightProfilesService.remove).mockRejectedValue(new weightProfilesService.DefaultProfileDeletionError());
    const res = await request(buildApp()).delete(`/api/weight-profiles/${profile.id}`);
    expect(res.status).toBe(409);
  });
});
