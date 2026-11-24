// Shared helpers and SLA thresholds. Keep thresholds in sync with perf/SLAs.md.
import http from "k6/http";
import { SharedArray } from "k6/data";

export const API = __ENV.API || "http://localhost:3000/api";
export const SMOKE = !!__ENV.SMOKE;
export const PASSWORD = "Str0ng!Pass";

export const users = new SharedArray("users", () => JSON.parse(open("../users.json")));

// ---- tokens: users.json tokens last 1h, so soak runs re-login per VU before expiry.
let cache = null;
export function tokenFor() {
  const now = Date.now();
  if (!cache) cache = { token: users[(__VU - 1) % users.length].token, at: now, i: (__VU - 1) % users.length };
  if (now - cache.at > 45 * 60 * 1000) {
    const r = http.post(`${API}/auth/login`, JSON.stringify({ email: users[cache.i].email, password: PASSWORD }), { headers: { "content-type": "application/json" }, tags: { name: "relogin" } });
    if (r.status === 200) cache = { ...cache, token: r.json("token"), at: now };
  }
  return cache.token;
}
export const authHeaders = (extra = {}) => ({ authorization: `Bearer ${tokenFor()}`, "content-type": "application/json", ...extra });

export function post(path, body, name) {
  return http.post(`${API}${path}`, JSON.stringify(body), { headers: authHeaders(), tags: { name } });
}
export function get(path, name) {
  return http.get(`${API}${path}`, { headers: authHeaders(), tags: { name } });
}

// ---- fixtures
export const SNIPPETS = {
  small: `function add(a, b) { return a + b; }\nconst password = "hunter2";\nfor (var i = 0; i < 10; i++) { console.log(add(i, 1)); }\n`,
  medium: Array.from({ length: 150 }, (_, i) => `function f${i}(a, b) {\n  if (a > b) { return a - b; }\n  for (var i = 0; i < a; i++) { b += i; }\n  return b;\n}\n`).join(""),
  large: Array.from({ length: 2500 }, (_, i) => `function f${i}(a, b) {\n  if (a > b) { return a - b; }\n  return b + ${i};\n}\n`).join("").slice(0, 190000),
  python: `def add(a, b):\n    return a + b\n\nprint(add(1, 2))\n`,
  // Known quadratic-parse shape from docs/EDGE_CASE_TEST_REPORT.md E-01. Resilience scenario only.
  pathological: 'password="""' + "a".repeat(40000),
};
export const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// ---- SLA thresholds (perf/SLAs.md). Tag requests with { name } to attach them.
export const sla = {
  health: { "http_req_duration{name:health}": ["p(95)<100", "p(99)<300"] },
  reads: {
    "http_req_duration{name:projects}": ["p(95)<300", "p(99)<800"],
    "http_req_duration{name:history}": ["p(95)<300", "p(99)<800"],
  },
  auth: {
    "http_req_duration{name:login}": ["p(95)<800", "p(99)<1500"],
    "http_req_duration{name:register}": ["p(95)<1000", "p(99)<2000"],
  },
  static: { "http_req_duration{name:static}": ["p(95)<2000", "p(99)<5000"] },
  upload: { "http_req_duration{name:upload}": ["p(95)<3000", "p(99)<6000"] },
  dynamic: { "http_req_duration{name:dynamic}": ["p(95)<15000", "p(99)<35000"] },
  weights: { "http_req_duration{name:weights}": ["p(95)<300", "p(99)<800"] },
  aiMock: { "http_req_duration{name:ai}": ["p(95)<1000", "p(99)<3000"] },
  aiReal: { "http_req_duration{name:ai}": ["p(95)<30000", "p(99)<60000"] },
  errors: (rate) => ({ http_req_failed: [`rate<${rate}`] }),
};

export const merge = (...o) => Object.assign({}, ...o);
