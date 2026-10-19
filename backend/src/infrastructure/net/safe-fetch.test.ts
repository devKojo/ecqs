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

describe("fetchRawSource blob-view URL rewriting", () => {
  function capturingFetch(body = "source code here"): ReturnType<typeof vi.fn> {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      text: () => Promise.resolve(body),
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    return fetchMock;
  }

  it("rewrites a github.com blob URL to raw.githubusercontent.com before fetching", async () => {
    const fetchMock = capturingFetch();

    const result = await fetchRawSource("https://github.com/devKojo/taskio/blob/main/resources/js/composables/useTwoFactorAuth.ts");

    const fetchedUrl = fetchMock.mock.calls[0]![0] as URL;
    expect(fetchedUrl.toString()).toBe(
      "https://raw.githubusercontent.com/devKojo/taskio/main/resources/js/composables/useTwoFactorAuth.ts"
    );
    expect(result.filename).toBe("useTwoFactorAuth.ts");
    expect(result.content).toBe("source code here");
  });

  it("rewrites a gitlab.com blob URL to its -/raw/ equivalent", async () => {
    const fetchMock = capturingFetch();

    await fetchRawSource("https://gitlab.com/group/subgroup/project/-/blob/main/src/index.ts");

    const fetchedUrl = fetchMock.mock.calls[0]![0] as URL;
    expect(fetchedUrl.toString()).toBe("https://gitlab.com/group/subgroup/project/-/raw/main/src/index.ts");
  });

  it("rewrites a bitbucket.org src view URL to its raw equivalent", async () => {
    const fetchMock = capturingFetch();

    await fetchRawSource("https://bitbucket.org/workspace/repo/src/main/src/index.ts");

    const fetchedUrl = fetchMock.mock.calls[0]![0] as URL;
    expect(fetchedUrl.toString()).toBe("https://bitbucket.org/workspace/repo/raw/main/src/index.ts");
  });

  it("leaves an already-raw URL unchanged", async () => {
    const fetchMock = capturingFetch();
    const rawUrl = "https://raw.githubusercontent.com/devKojo/taskio/main/src/index.ts";

    await fetchRawSource(rawUrl);

    const fetchedUrl = fetchMock.mock.calls[0]![0] as URL;
    expect(fetchedUrl.toString()).toBe(rawUrl);
  });

  it("leaves a non-git-host URL unchanged", async () => {
    const fetchMock = capturingFetch();
    const url = "https://example.com/some/blob/path/file.js";

    await fetchRawSource(url);

    const fetchedUrl = fetchMock.mock.calls[0]![0] as URL;
    expect(fetchedUrl.toString()).toBe(url);
  });
});

describe("fetchRawSource redirect handling", () => {
  function redirect(location: string, status = 302) {
    return { ok: false, status, headers: new Headers({ location }), text: () => Promise.resolve("") };
  }
  function ok(body: string) {
    return { ok: true, status: 200, headers: new Headers(), text: () => Promise.resolve(body) };
  }
  function mockSequence(...responses: unknown[]): ReturnType<typeof vi.fn> {
    const fn = vi.fn();
    for (const r of responses) fn.mockResolvedValueOnce(r);
    global.fetch = fn as unknown as typeof fetch;
    return fn;
  }

  it.each([
    ["loopback", "http://127.0.0.1/secret"],
    ["a private network address", "http://10.0.0.5/internal"],
    ["the cloud metadata address", "http://169.254.169.254/latest/meta-data/"],
    ["localhost", "http://localhost/admin"],
  ])("blocks a public URL that redirects to %s, without requesting it", async (_label, target) => {
    const fetchMock = mockSequence(redirect(target), ok("SECRET"));

    await expect(fetchRawSource("http://8.8.8.8/a.js")).rejects.toThrow(UnsafeUrlError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("blocks a redirect to a non-http(s) scheme", async () => {
    mockSequence(redirect("ftp://8.8.4.4/a.js"));
    await expect(fetchRawSource("http://8.8.8.8/a.js")).rejects.toThrow("Only http(s) URLs are allowed");
  });

  it("follows a redirect between public hosts and names the file after the final URL", async () => {
    const fetchMock = mockSequence(redirect("http://1.1.1.1/final/lib.js", 301), ok("export const a = 1;"));

    const result = await fetchRawSource("http://8.8.8.8/start.js");
    expect(result).toEqual({ filename: "lib.js", content: "export const a = 1;" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("resolves a relative Location header against the current URL", async () => {
    mockSequence(redirect("/moved/file.js"), ok("ok"));

    const result = await fetchRawSource("http://8.8.8.8/old/file.js");
    expect(result.filename).toBe("file.js");
  });

  it("gives up after too many redirects", async () => {
    const fetchMock = vi.fn().mockResolvedValue(redirect("http://1.1.1.1/loop.js"));
    global.fetch = fetchMock as unknown as typeof fetch;

    await expect(fetchRawSource("http://8.8.8.8/start.js")).rejects.toThrow("Too many redirects");
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(7);
  });
});
