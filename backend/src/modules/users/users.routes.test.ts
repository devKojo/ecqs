import { describe, it, expect, vi, beforeAll } from "vitest";
import request from "supertest";
import express from "express";
import jwt from "jsonwebtoken";
import { usersRouter } from "./users.routes";
import * as usersService from "./users.service";

vi.mock("./users.service", async () => {
  const actual = await vi.importActual<typeof import("./users.service")>("./users.service");
  return {
    ...actual,
    getUser: vi.fn(),
    listUsers: vi.fn(),
    updateUser: vi.fn(),
    deleteUser: vi.fn(),
  };
});

beforeAll(() => {
  process.env.JWT_SECRET = "test-secret";
});

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/users", usersRouter);
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(400).json({ error: "ValidationError" });
  });
  return app;
}

const dto = { id: "user-1", email: "user@example.com", createdAt: new Date().toISOString() };

function authHeader() {
  const token = jwt.sign({ sub: dto.id, email: dto.email }, "test-secret");
  return `Bearer ${token}`;
}

describe("users routes", () => {
  it("GET /api/users/me requires auth", async () => {
    const res = await request(buildApp()).get("/api/users/me");
    expect(res.status).toBe(401);
  });

  it("GET /api/users/me returns the current user", async () => {
    vi.mocked(usersService.getUser).mockResolvedValue(dto as never);

    const res = await request(buildApp()).get("/api/users/me").set("Authorization", authHeader());
    expect(res.status).toBe(200);
    expect(res.body).toEqual(dto);
  });

  it("GET /api/users/:id returns 404 when missing", async () => {
    vi.mocked(usersService.getUser).mockResolvedValue(null);

    const res = await request(buildApp()).get("/api/users/does-not-exist");
    expect(res.status).toBe(404);
  });

  it("GET /api/users lists users", async () => {
    vi.mocked(usersService.listUsers).mockResolvedValue([dto] as never);

    const res = await request(buildApp()).get("/api/users");
    expect(res.status).toBe(200);
    expect(res.body).toEqual([dto]);
  });

  it("PATCH /api/users/me updates the email", async () => {
    vi.mocked(usersService.updateUser).mockResolvedValue({ ...dto, email: "new@example.com" } as never);

    const res = await request(buildApp())
      .patch("/api/users/me")
      .set("Authorization", authHeader())
      .send({ email: "new@example.com" });
    expect(res.status).toBe(200);
    expect(res.body.email).toBe("new@example.com");
  });

  it("PATCH /api/users/me returns 409 on email conflict", async () => {
    vi.mocked(usersService.updateUser).mockRejectedValue(new usersService.EmailInUseError());

    const res = await request(buildApp())
      .patch("/api/users/me")
      .set("Authorization", authHeader())
      .send({ email: "taken@example.com" });
    expect(res.status).toBe(409);
  });

  it("DELETE /api/users/me deletes the account", async () => {
    vi.mocked(usersService.deleteUser).mockResolvedValue(true);

    const res = await request(buildApp()).delete("/api/users/me").set("Authorization", authHeader());
    expect(res.status).toBe(204);
  });
});
