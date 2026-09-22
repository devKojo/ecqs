import { describe, it, expect, vi, afterEach } from "vitest";
import { fetchRawSource, FetchFailedError, UnsafeUrlError } from "./safe-fetch";

const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

function mockFetchResponse(status: number, body = ""): void {
  global.fetch = vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(),
    text: () => Promise.resolve(body),
  }) as unknown as typeof fetch;
}

describe("fetchRawSource", () => {
  it("gives a specific private-repo hint for a 404 on a known git host", async () => {
    mockFetchResponse(404);

    await expect(fetchRawSource("https://raw.githubusercontent.com/org/private-repo/main/file.js")).rejects.toThrow(
      /private repository/i
    );
  });

  it("gives a specific private-repo hint for a 404 on github.com itself", async () => {
    mockFetchResponse(404);

    await expect(fetchRawSource("https://github.com/org/private-repo/blob/main/file.js")).rejects.toThrow(FetchFailedError);
    mockFetchResponse(404);
    await expect(fetchRawSource("https://github.com/org/private-repo/blob/main/file.js")).rejects.toThrow(/private repository/i);
  });

  it("gives a plain status-code error for a 404 on a non-git host", async () => {
    mockFetchResponse(404);

    await expect(fetchRawSource("https://example.com/missing.js")).rejects.toThrow("Request failed with status 404");
  });

  it("gives a plain status-code error for a non-404 failure on a git host", async () => {
    mockFetchResponse(500);

    await expect(fetchRawSource("https://raw.githubusercontent.com/org/repo/main/file.js")).rejects.toThrow(
      "Request failed with status 500"
    );
  });

  it("succeeds normally for a reachable public file", async () => {
    mockFetchResponse(200, "console.log('hi');");

    const result = await fetchRawSource("https://raw.githubusercontent.com/org/repo/main/file.js");
    expect(result.content).toBe("console.log('hi');");
    expect(result.filename).toBe("file.js");
  });

  it("still rejects unsafe URLs before ever calling fetch", async () => {
    global.fetch = vi.fn();
    await expect(fetchRawSource("http://169.254.169.254/latest/meta-data")).rejects.toThrow(UnsafeUrlError);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});
