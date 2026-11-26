import { describe, it, expect, vi } from "vitest";

// workspace-reaper.ts creates a Redis connection and a BullMQ queue on import. findStaleWorkspaces is pure, so neither
// is needed here, and without these mocks a machine with no Redis prints "[ioredis] Unhandled error event" noise.
vi.mock("@infra/redis/connection", () => ({ redisConnection: {} }));
vi.mock("bullmq", () => ({ Queue: class {}, Worker: class {} }));
vi.mock("@infra/database/prisma", () => ({ prisma: {} }));
import { findStaleWorkspaces, type AnalysisLookup } from "./workspace-reaper";

const HOUR = 60 * 60 * 1000;

describe("findStaleWorkspaces", () => {
  it("flags a workspace with no matching Analysis row", async () => {
    const lookup: AnalysisLookup = async () => null;
    const stale = await findStaleWorkspaces([{ analysisId: "orphan", mtimeMs: Date.now() }], lookup);
    expect(stale).toEqual(["orphan"]);
  });

  it("does not flag a fresh in-progress analysis", async () => {
    const lookup: AnalysisLookup = async () => ({ status: "PROCESSING" });
    const stale = await findStaleWorkspaces([{ analysisId: "in-flight", mtimeMs: Date.now() }], lookup);
    expect(stale).toEqual([]);
  });

  it("does not flag a terminal analysis that is still within the grace window", async () => {
    const lookup: AnalysisLookup = async () => ({ status: "COMPLETED" });
    const now = Date.now();
    const stale = await findStaleWorkspaces([{ analysisId: "recent", mtimeMs: now - 60_000 }], lookup, now);
    expect(stale).toEqual([]);
  });

  it("flags a terminal analysis older than the grace window", async () => {
    const lookup: AnalysisLookup = async () => ({ status: "ANALYSIS_COMPLETE" });
    const now = Date.now();
    const stale = await findStaleWorkspaces([{ analysisId: "old", mtimeMs: now - 2 * HOUR }], lookup, now);
    expect(stale).toEqual(["old"]);
  });
});
