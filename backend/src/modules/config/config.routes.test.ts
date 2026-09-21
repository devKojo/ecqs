import { describe, it, expect, afterEach } from "vitest";
import request from "supertest";
import { createApp } from "../../app";

describe("GET /api/config", () => {
  const original = process.env.REPO_ANALYSIS_ENABLED;

  afterEach(() => {
    if (original === undefined) delete process.env.REPO_ANALYSIS_ENABLED;
    else process.env.REPO_ANALYSIS_ENABLED = original;
  });

  it("reports repoAnalysisEnabled: true by default", async () => {
    delete process.env.REPO_ANALYSIS_ENABLED;
    const res = await request(createApp()).get("/api/config");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ repoAnalysisEnabled: true });
  });

  it("reports repoAnalysisEnabled: false when disabled", async () => {
    process.env.REPO_ANALYSIS_ENABLED = "false";
    const res = await request(createApp()).get("/api/config");
    expect(res.body).toEqual({ repoAnalysisEnabled: false });
  });
});
