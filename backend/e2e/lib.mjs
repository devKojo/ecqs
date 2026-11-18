// Shared helpers for the live-stack E2E / edge-case regression suites in this folder.
// These talk to a RUNNING backend (see README.md); they are not part of `npm test`.
import fs from "node:fs";

export const API = process.env.API || "http://localhost:3000/api";
export const results = [];

export async function call(method, path, { body, tok, raw, timeout = 300000, base = API } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (tok) headers.authorization = `Bearer ${tok}`;
  const t0 = Date.now();
  try {
    const res = await fetch(base + path, { method, headers, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)), signal: AbortSignal.timeout(timeout) });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, json, ms: Date.now() - t0, size: text.length, headers: res.headers };
  } catch (e) {
    return { status: 0, json: String(e), ms: Date.now() - t0, size: 0, headers: new Headers() };
  }
}

// Each suite registers its own throw-away accounts, so suites can run in any order and in parallel.
export async function newUser(tag, base = API) {
  const email = `e2e.${tag}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}@example.com`;
  const r = await call("POST", "/auth/register", { body: { fullName: "Edge Tester", email, password: "Str0ng!Pass" }, base });
  if (!r.json?.token) throw new Error(`Could not register a test user (${r.status}): ${JSON.stringify(r.json).slice(0, 200)}`);
  return r.json.token;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const short = (v, n = 150) => (typeof v === "string" ? v : (JSON.stringify(v) ?? "undefined")).replace(/\s+/g, " ").slice(0, n);

// `known: "reason"` marks a defect that is understood but not fixed yet. It is reported as KNOWN and does not fail the
// suite; the day it starts passing it is reported as FIXED so the marker can be removed.
export function check(id, desc, pass, detail = "", { known } = {}) {
  const status = pass ? (known ? "FIXED" : "PASS") : known ? "KNOWN" : "FAIL";
  results.push({ id, desc, pass, status, known: known ?? null, detail });
  console.log(`${status} ${id} ${desc}${detail ? "  -> " + detail : ""}${known && !pass ? `  [known: ${known}]` : ""}`);
}

export async function par(items, n, fn) {
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
  return out;
}

export function finish(name) {
  const count = (s) => results.filter((r) => r.status === s).length;
  const failed = count("FAIL");
  console.log(`\n${name}: ${results.length} checks | PASS ${count("PASS")} | FAIL ${failed} | KNOWN ${count("KNOWN")} | FIXED(remove marker) ${count("FIXED")}`);
  if (process.env.E2E_REPORT_DIR) {
    fs.mkdirSync(process.env.E2E_REPORT_DIR, { recursive: true });
    fs.writeFileSync(`${process.env.E2E_REPORT_DIR}/${name}.json`, JSON.stringify(results, null, 1));
  }
  process.exitCode = failed ? 1 : 0;
}

export async function requireBackend() {
  const r = await call("GET", "/health", { timeout: 5000 });
  if (r.status !== 200) {
    console.error(`Backend not reachable at ${API}. Start it first (npm run dev:backend).`);
    process.exit(2);
  }
}
