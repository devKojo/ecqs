import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import express from "express";
import { workspaceRouter } from "../workspace.routes";
import * as uploadService from "./upload.service";
import { InvalidZipError } from "./zip-extract";
import { authHeaderFor } from "@modules/auth/test-auth-helper";

vi.mock("../workspace.service");
vi.mock("@modules/workspace-history/workspace-history.service");
vi.mock("./upload.service", async () => {
  const actual = await vi.importActual<typeof import("./upload.service")>("./upload.service");
  return { ...actual, createUploadUrl: vi.fn(), inspectUpload: vi.fn(), readUpload: vi.fn() };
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

describe("workspace upload routes", () => {
  it("requires authentication", async () => {
    const res = await request(buildApp()).post("/api/workspace/uploads/presign").send({ filename: "a.js", size: 10 });
    expect(res.status).toBe(401);
  });

  it("POST /uploads/presign returns the presigned upload for the caller", async () => {
    const presigned = { key: `workspace-uploads/${USER}/x/a.js`, url: "https://s3/x", method: "PUT", headers: {}, expiresInSeconds: 300, kind: "file", maxBytes: 200000 };
    vi.mocked(uploadService.createUploadUrl).mockResolvedValue(presigned as never);

    const res = await request(buildApp()).post("/api/workspace/uploads/presign").set("Authorization", auth).send({ filename: "a.js", size: 10 });

    expect(res.status).toBe(201);
    expect(res.body).toEqual(presigned);
    expect(uploadService.createUploadUrl).toHaveBeenCalledWith(USER, { filename: "a.js", size: 10 });
  });

  it("POST /uploads/presign validates the body", async () => {
    const res = await request(buildApp()).post("/api/workspace/uploads/presign").set("Authorization", auth).send({ filename: "", size: -1 });
    expect(res.status).toBe(400);
  });

  it("maps an oversized upload to 413", async () => {
    vi.mocked(uploadService.createUploadUrl).mockRejectedValue(new uploadService.UploadRejectedError("too big", 413));
    const res = await request(buildApp()).post("/api/workspace/uploads/presign").set("Authorization", auth).send({ filename: "a.js", size: 9999999 });
    expect(res.status).toBe(413);
    expect(res.body.error).toBe("too big");
  });

  it("maps unconfigured storage to 503", async () => {
    vi.mocked(uploadService.createUploadUrl).mockRejectedValue(new uploadService.StorageNotConfiguredError());
    const res = await request(buildApp()).post("/api/workspace/uploads/presign").set("Authorization", auth).send({ filename: "a.js", size: 10 });
    expect(res.status).toBe(503);
  });

  it("POST /uploads/inspect returns 404 for a missing/foreign object and 400 for a bad ZIP", async () => {
    vi.mocked(uploadService.inspectUpload).mockRejectedValueOnce(new uploadService.UploadNotFoundError());
    const missing = await request(buildApp()).post("/api/workspace/uploads/inspect").set("Authorization", auth).send({ key: "k" });
    expect(missing.status).toBe(404);

    vi.mocked(uploadService.inspectUpload).mockRejectedValueOnce(new InvalidZipError());
    const bad = await request(buildApp()).post("/api/workspace/uploads/inspect").set("Authorization", auth).send({ key: "k" });
    expect(bad.status).toBe(400);
  });

  it("POST /uploads/read passes the chosen paths through", async () => {
    vi.mocked(uploadService.readUpload).mockResolvedValue({ files: [{ path: "a.js", content: "x" }] });
    const res = await request(buildApp()).post("/api/workspace/uploads/read").set("Authorization", auth).send({ key: "k", paths: ["a.js"] });
    expect(res.status).toBe(200);
    expect(res.body.files[0].content).toBe("x");
    expect(uploadService.readUpload).toHaveBeenCalledWith(USER, "k", ["a.js"]);
  });
});
