import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import express from "express";
import { workspaceRouter } from "../workspace.routes";
import * as uploadService from "./upload.service";
import { createUploadLimiter, uploadHandler, uploadMiddleware } from "./upload.controller";
import { InvalidZipError } from "./zip-extract";
import { authHeaderFor } from "@modules/auth/test-auth-helper";
import { requireAuth } from "@modules/auth/auth.middleware";

vi.mock("../workspace.service");
vi.mock("@modules/workspace-history/workspace-history.service");
vi.mock("./upload.service", async () => {
  const actual = await vi.importActual<typeof import("./upload.service")>("./upload.service");
  return { ...actual, storeUpload: vi.fn(), readUpload: vi.fn() };
});

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use("/api/workspace", workspaceRouter);
  app.use((_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(400).json({ error: "ValidationError" });
  });
  return app;
}

const USER = "99999999-9999-9999-9999-999999999999";
let auth: string;

beforeAll(() => {
  process.env.JWT_SECRET = "test-secret";
  auth = authHeaderFor(USER);
});

beforeEach(() => vi.resetAllMocks());

const stored = { key: `workspace-uploads/${USER}/abc.js`, kind: "file" as const, files: [{ path: "app.js", size: 3, content: "x=1" }], skipped: [], truncated: false };

describe("POST /api/workspace/uploads", () => {
  it("requires authentication", async () => {
    const res = await request(buildApp()).post("/api/workspace/uploads").attach("file", Buffer.from("x"), "a.js");
    expect(res.status).toBe(401);
  });

  it("stores the uploaded file for the caller and returns what the editors need", async () => {
    vi.mocked(uploadService.storeUpload).mockResolvedValue(stored);

    const res = await request(buildApp()).post("/api/workspace/uploads").set("Authorization", auth).attach("file", Buffer.from("x=1"), "app.js");

    expect(res.status).toBe(201);
    expect(res.body).toEqual(stored);
    const [userId, upload] = vi.mocked(uploadService.storeUpload).mock.calls[0]!;
    expect(userId).toBe(USER);
    expect(upload.originalname).toBe("app.js");
    expect(upload.buffer.toString()).toBe("x=1");
  });

  it("asks for a file when none is sent", async () => {
    const res = await request(buildApp()).post("/api/workspace/uploads").set("Authorization", auth).field("note", "x");
    expect(res.status).toBe(400);
  });

  it("rejects a file over the hard ceiling with a clear 413 before the service runs", async () => {
    const res = await request(buildApp())
      .post("/api/workspace/uploads")
      .set("Authorization", auth)
      .attach("file", Buffer.alloc(10 * 1024 * 1024 + 1024), "huge.zip");

    expect(res.status).toBe(413);
    expect(res.body.error).toContain("too large");
    expect(uploadService.storeUpload).not.toHaveBeenCalled();
  });

  it.each([
    ["a rejected file", new uploadService.UploadRejectedError("nope", 413), 413],
    ["a bad ZIP", new InvalidZipError(), 400],
    ["storage trouble", new uploadService.StorageUnavailableError("S3 is unhappy"), 502],
    ["unconfigured storage", new uploadService.StorageNotConfiguredError(), 503],
  ])("maps %s to its status", async (_label, error, status) => {
    vi.mocked(uploadService.storeUpload).mockRejectedValue(error);
    const res = await request(buildApp()).post("/api/workspace/uploads").set("Authorization", auth).attach("file", Buffer.from("x"), "a.js");
    expect(res.status).toBe(status);
    expect(res.body.error).toBeTruthy();
  });
});

describe("upload rate limit", () => {
  it("allows only N uploads per minute per user, and counts users separately", async () => {
    vi.mocked(uploadService.storeUpload).mockResolvedValue(stored);
    const app = express();
    app.use(requireAuth);
    app.post("/uploads", createUploadLimiter(2), uploadMiddleware, uploadHandler);

    const upload = (token: string) => request(app).post("/uploads").set("Authorization", token).attach("file", Buffer.from("x"), "a.js");
    const other = authHeaderFor("11111111-1111-1111-1111-111111111111");

    expect((await upload(auth)).status).toBe(201);
    expect((await upload(auth)).status).toBe(201);
    const limited = await upload(auth);
    expect(limited.status).toBe(429);
    expect(limited.body.error).toContain("Too many uploads");

    expect((await upload(other)).status).toBe(201);
  });
});

describe("POST /api/workspace/uploads/read", () => {
  it("passes the chosen paths through for the caller", async () => {
    vi.mocked(uploadService.readUpload).mockResolvedValue({ files: [{ path: "a.js", content: "x" }] });
    const res = await request(buildApp()).post("/api/workspace/uploads/read").set("Authorization", auth).send({ key: "k", paths: ["a.js"] });
    expect(res.status).toBe(200);
    expect(res.body.files[0].content).toBe("x");
    expect(uploadService.readUpload).toHaveBeenCalledWith(USER, "k", ["a.js"]);
  });

  it("returns 404 for a missing or foreign object", async () => {
    vi.mocked(uploadService.readUpload).mockRejectedValue(new uploadService.UploadNotFoundError());
    const res = await request(buildApp()).post("/api/workspace/uploads/read").set("Authorization", auth).send({ key: "k" });
    expect(res.status).toBe(404);
  });
});
