import dns from "node:dns/promises";
import net from "node:net";

const FETCH_TIMEOUT_MS = 10_000;
const MAX_CONTENT_LENGTH = 300_000;

export class UnsafeUrlError extends Error {}
export class FetchFailedError extends Error {}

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

export interface FetchedSource {
  filename: string;
  content: string;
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

  await assertPublicHost(url.hostname);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(url, { signal: controller.signal, redirect: "follow" });
    if (!response.ok) {
      throw new FetchFailedError(`Request failed with status ${response.status}`);
    }

    const contentLength = response.headers.get("content-length");
    if (contentLength && Number(contentLength) > MAX_CONTENT_LENGTH) {
      throw new FetchFailedError("File is too large");
    }

    const text = await response.text();
    const content = text.length > MAX_CONTENT_LENGTH ? text.slice(0, MAX_CONTENT_LENGTH) : text;

    const filename = decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() || "source.txt");

    return { filename, content };
  } catch (err) {
    if (err instanceof UnsafeUrlError || err instanceof FetchFailedError) throw err;
    throw new FetchFailedError(err instanceof Error ? err.message : "Fetch failed");
  } finally {
    clearTimeout(timeout);
  }
}
