import dns from "node:dns/promises";
import net from "node:net";

const FETCH_TIMEOUT_MS = 10_000;
// Same cap the analysis endpoints enforce (MAX_CODE_LENGTH in workspace.types.ts), so what loads is always analysable.
const MAX_CONTENT_LENGTH = 200_000;

export class UnsafeUrlError extends Error {}
export class FetchFailedError extends Error {}
export class SourceTooLargeError extends Error {
  constructor() {
    super("That file is too long. Source code is limited to 200,000 characters per source.");
  }
}

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((p) => Number.isNaN(p))) return true;
  const [a, b] = parts;
  if (a === 127) return true; // loopback
  if (a === 10) return true; // private
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 168) return true; // private
  if (a === 169 && b === 254) return true; // link-local / cloud metadata
  if (a === 0) return true;
  return false;
}

function isPrivateIPv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === "::1") return true; // loopback
  if (normalized.startsWith("fe80:")) return true; // link-local
  if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true; // unique local
  if (normalized.startsWith("::ffff:")) return isPrivateIPv4(normalized.replace("::ffff:", ""));
  return false;
}

async function assertPublicHost(hostname: string): Promise<void> {
  if (net.isIP(hostname)) {
    const isPrivate = net.isIPv6(hostname) ? isPrivateIPv6(hostname) : isPrivateIPv4(hostname);
    if (isPrivate) throw new UnsafeUrlError("URL resolves to a private or reserved address");
    return;
  }

  if (hostname === "localhost") throw new UnsafeUrlError("URL resolves to a private or reserved address");

  const records = await dns.lookup(hostname, { all: true }).catch(() => {
    throw new UnsafeUrlError("Could not resolve host");
  });

  for (const { address, family } of records) {
    const isPrivate = family === 6 ? isPrivateIPv6(address) : isPrivateIPv4(address);
    if (isPrivate) throw new UnsafeUrlError("URL resolves to a private or reserved address");
  }
}

const MAX_REDIRECTS = 5;

function isRedirect(response: Response): boolean {
  return response.status >= 300 && response.status < 400 && Boolean(response.headers.get("location"));
}

export interface FetchedSource {
  filename: string;
  content: string;
}

// A pasted URL is almost always copied straight from the browser's file
// view (github.com/.../blob/..., gitlab.com/.../-/blob/..., bitbucket.org/
// .../src/...), which serves an HTML page wrapping the file, not the file
// itself - fetching it literally would hand the analyzer a full HTML
// document instead of source code. Rewrite the well-known "blob view"
// shapes to their raw-content equivalent before ever making the request;
// anything that doesn't match one of these patterns (including an
// already-raw URL) passes through unchanged.
const BLOB_TO_RAW_REWRITES: { host: string; pattern: RegExp; toRaw: (match: RegExpMatchArray) => string }[] = [
  {
    host: "github.com",
    pattern: /^\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.+)$/,
    toRaw: ([, org, repo, ref, path]) => `https://raw.githubusercontent.com/${org}/${repo}/${ref}/${path}`,
  },
  {
    host: "gitlab.com",
    pattern: /^\/(.+)\/-\/blob\/([^/]+)\/(.+)$/,
    toRaw: ([, projectPath, ref, path]) => `https://gitlab.com/${projectPath}/-/raw/${ref}/${path}`,
  },
  {
    host: "bitbucket.org",
    pattern: /^\/([^/]+)\/([^/]+)\/src\/([^/]+)\/(.+)$/,
    toRaw: ([, workspace, repo, ref, path]) => `https://bitbucket.org/${workspace}/${repo}/raw/${ref}/${path}`,
  },
];

function toRawContentUrl(url: URL): URL {
  const rewrite = BLOB_TO_RAW_REWRITES.find((r) => r.host === url.hostname);
  if (!rewrite) return url;

  const match = url.pathname.match(rewrite.pattern);
  if (!match) return url;

  return new URL(rewrite.toRaw(match));
}

// GitHub/GitLab/Bitbucket all return 404 (never 403) for a private repo an
// unauthenticated request can't see - the same status a genuinely missing
// file would get, so a bare "Request failed with status 404" is actively
// misleading here. This tool only ever fetches anonymously (no PAT/OAuth),
// so it can never distinguish the two cases either - the best it can do is
// name the likely cause on a known git host.
const KNOWN_GIT_HOSTS = [/(^|\.)github\.com$/, /(^|\.)raw\.githubusercontent\.com$/, /(^|\.)gitlab\.com$/, /(^|\.)bitbucket\.org$/];

function isKnownGitHost(hostname: string): boolean {
  return KNOWN_GIT_HOSTS.some((pattern) => pattern.test(hostname));
}

/**
 * Fetches a raw source file from a user-supplied URL, guarding against SSRF:
 * only http(s), and only hostnames that don't resolve to a private/loopback/
 * link-local/reserved address (blocks internal services and cloud metadata
 * endpoints).
 */
export async function fetchRawSource(rawUrl: string): Promise<FetchedSource> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new UnsafeUrlError("Invalid URL");
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new UnsafeUrlError("Only http(s) URLs are allowed");
  }

  url = toRawContentUrl(url);
  await assertPublicHost(url.hostname);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    // Redirects are followed by hand: letting fetch() follow them would skip the check above, so a
    // public URL could bounce the request to loopback, a private network or a cloud metadata
    // address. Every hop is re-validated (scheme and resolved address) before it is requested.
    let response = await fetch(url, { signal: controller.signal, redirect: "manual" });
    for (let hops = 0; isRedirect(response); hops++) {
      if (hops >= MAX_REDIRECTS) throw new FetchFailedError("Too many redirects");
      let next: URL;
      try {
        next = new URL(response.headers.get("location")!, url);
      } catch {
        throw new UnsafeUrlError("Invalid redirect URL");
      }
      if (next.protocol !== "http:" && next.protocol !== "https:") throw new UnsafeUrlError("Only http(s) URLs are allowed");
      await assertPublicHost(next.hostname);
      url = next;
      response = await fetch(url, { signal: controller.signal, redirect: "manual" });
    }
    if (!response.ok) {
      if (response.status === 404 && isKnownGitHost(url.hostname)) {
        throw new FetchFailedError(
          "File not found (404). If this is a private repository, that's expected - GitHub/GitLab/Bitbucket return 404 for both a missing file and a private repo you don't have access to, since this tool fetches anonymously with no login. Paste the code directly or use Upload Files instead."
        );
      }
      throw new FetchFailedError(`Request failed with status ${response.status}`);
    }

    const contentLength = response.headers.get("content-length");
    if (contentLength && Number(contentLength) > MAX_CONTENT_LENGTH * 4) {
      throw new SourceTooLargeError();
    }

    const text = await response.text();
    if (text.length > MAX_CONTENT_LENGTH) throw new SourceTooLargeError();
    const content = text;

    const filename = decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() || "source.txt");

    return { filename, content };
  } catch (err) {
    if (err instanceof UnsafeUrlError || err instanceof FetchFailedError || err instanceof SourceTooLargeError) throw err;
    throw new FetchFailedError(err instanceof Error ? err.message : "Fetch failed");
  } finally {
    clearTimeout(timeout);
  }
}
