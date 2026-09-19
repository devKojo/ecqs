import { describe, it, expect, vi } from "vitest";
import request from "supertest";
import express from "express";
import { authRouter } from "./auth.routes";
import * as authService from "./auth.service";

vi.mock("./auth.service", async () => {
  const actual = await vi.importActual<typeof import("./auth.service")>("./auth.service");
  return {
    ...actual,
    register: vi.fn(),
    login: vi.fn(),
  };
});

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/auth", authRouter);
  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(400).json({ error: "ValidationError" });
  });
  return app;
}

const authResult = {
  user: { id: "11111111-1111-1111-1111-111111111111", email: "user@example.com", createdAt: new Date().toISOString() },
  token: "signed.jwt.token",
};

describe("auth routes", () => {
  it("POST /api/auth/register creates a user", async () => {
    vi.mocked(authService.register).mockResolvedValue(authResult as never);

    const res = await request(buildApp())
      .post("/api/auth/register")
      .send({ email: "user@example.com", password: "password123" });

    expect(res.status).toBe(201);
    expect(res.body).toEqual(authResult);
  });

  it("POST /api/auth/register rejects a short password", async () => {
    const res = await request(buildApp())
      .post("/api/auth/register")
      .send({ email: "user@example.com", password: "short" });
    expect(res.status).toBe(400);
  });

  it("POST /api/auth/register returns 409 when email is already in use", async () => {
    vi.mocked(authService.register).mockRejectedValue(new authService.EmailInUseError());

    const res = await request(buildApp())
      .post("/api/auth/register")
      .send({ email: "user@example.com", password: "password123" });
    expect(res.status).toBe(409);
  });

  it("POST /api/auth/login succeeds with valid credentials", async () => {
    vi.mocked(authService.login).mockResolvedValue(authResult as never);

    const res = await request(buildApp())
      .post("/api/auth/login")
      .send({ email: "user@example.com", password: "password123" });

    expect(res.status).toBe(200);
    expect(res.body).toEqual(authResult);
  });

  it("POST /api/auth/login returns 401 on invalid credentials", async () => {
    vi.mocked(authService.login).mockRejectedValue(new authService.InvalidCredentialsError());

    const res = await request(buildApp())
      .post("/api/auth/login")
      .send({ email: "user@example.com", password: "wrong" });
    expect(res.status).toBe(401);
  });
});
