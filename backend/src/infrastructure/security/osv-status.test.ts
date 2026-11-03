import { afterEach, describe, expect, it, vi } from "vitest";
import { checkDependencies, checkDependenciesWithStatus } from "./osv-client";

const manifest = { ecosystem: "npm", entries: [{ name: "lodash", version: "4.17.15" }] } as Parameters<typeof checkDependencies>[0];

describe("checkDependenciesWithStatus (spec 9.4)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("an empty manifest is ok with no results and makes no request", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await checkDependenciesWithStatus({ ecosystem: "npm", entries: [] } as typeof manifest)).toEqual({ status: "ok", results: [] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("an HTTP error is failed, not a clean result", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 503 }));
    const out = await checkDependenciesWithStatus(manifest);
    expect(out.status).toBe("failed");
    expect(out.results).toEqual([]);
    expect(out.reason).toContain("503");
  });

  it("a network error is failed", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    const out = await checkDependenciesWithStatus(manifest);
    expect(out).toMatchObject({ status: "failed", results: [] });
    expect(out.reason).toBeTruthy();
  });

  it("a timeout is reported as a timeout", async () => {
    const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(abort));
    expect((await checkDependenciesWithStatus(manifest)).reason).toMatch(/timed out/i);
  });

  it("a successful answer with no vulnerabilities is ok and empty (a real clean result)", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ results: [{}] }) }));
    expect(await checkDependenciesWithStatus(manifest)).toEqual({ status: "ok", results: [] });
  });

  it("checkDependencies keeps its legacy empty-on-failure behaviour for Repo Analysis", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    expect(await checkDependencies(manifest)).toEqual([]);
  });
});
