// Scenarios 8-10 in one script, selected with -e MODE=
//   mixed       (default) 30 min steady weighted workload at PEAK req/s (default 30)
//   soak        same workload at 70% of PEAK for SOAK_HOURS (default 2). Run check-containers.mjs before and after.
//   resilience  mixed workload plus a pathological-input stream starting at minute 3. Restart Postgres manually at
//               minute 6 (`Restart-Service postgresql-x64-18`) and watch recovery in the output. Compare against a
//               prior `mixed` run.
// Mix: reads/health 74%, static 20%, dynamic 3%, AI 3% (stub the LLM, or keep PEAK low if using the real key).
//   -e NO_HEAVY=1 removes the dynamic and AI share (smoke runs that must not spawn containers or call the LLM).
import http from "k6/http";
import { check } from "k6";
import { API, SMOKE, SNIPPETS, pick, get, post, authHeaders, sla, merge } from "./lib.js";

const MODE = __ENV.MODE || "mixed";
const PEAK = Number(__ENV.PEAK || 30);
const HOURS = Number(__ENV.SOAK_HOURS || 2);
const rate = SMOKE ? 2 : MODE === "soak" ? Math.round(PEAK * 0.7) : PEAK;
const duration = SMOKE ? "30s" : MODE === "soak" ? `${HOURS}h` : "30m";

// Postgres restart is expected to cause a burst of 5xx in resilience mode; the threshold below allows for it.
const errBudget = MODE === "resilience" ? 0.05 : 0.005;

const scenarios = {
  workload: { executor: "constant-arrival-rate", exec: "workload", rate, timeUnit: "1s", duration, preAllocatedVUs: 100, maxVUs: 400 },
};
if (MODE === "resilience" && !SMOKE) {
  scenarios.pathological = { executor: "constant-arrival-rate", exec: "pathological", rate: 1, timeUnit: "5s", startTime: "3m", duration: "10m", preAllocatedVUs: 5, maxVUs: 20 };
  scenarios.probe = { executor: "constant-arrival-rate", exec: "probe", rate: 2, timeUnit: "1s", duration, preAllocatedVUs: 5, maxVUs: 20 };
}

export const options = {
  scenarios,
  // Smoke runs only validate the script; SLA thresholds are enforced on real runs.
  thresholds: SMOKE ? {} : merge(sla.reads, sla.static, sla.dynamic, sla.errors(errBudget), {
    // isolation: the health probe must stay responsive; resilience mode allows 2 s during the abuse window
    "http_req_duration{name:health}": [MODE === "resilience" ? "p(95)<2000" : "p(95)<600"],
  }),
};

// -e NO_HEAVY=1 drops the dynamic and AI requests (the last 6%), e.g. for smoke runs that must not spawn containers or call the LLM.
const NO_HEAVY = !!__ENV.NO_HEAVY;

export function workload() {
  const x = NO_HEAVY ? Math.random() * 0.94 : Math.random();
  if (x < 0.30) check(get("/projects", "projects"), { ok: (r) => r.status === 200 });
  else if (x < 0.50) check(get("/workspace-history", "history"), { ok: (r) => r.status === 200 });
  else if (x < 0.74) check(http.get(`${API}/health`, { tags: { name: "health" } }), { ok: (r) => r.status === 200 });
  else if (x < 0.94) check(post("/workspace/static-analysis", { code: pick([SNIPPETS.small, SNIPPETS.medium]), language: "javascript" }, "static"), { ok: (r) => r.status === 200 });
  else if (x < 0.97) check(post("/workspace/dynamic-analysis", { code: SNIPPETS.small, language: "javascript" }, "dynamic"), { ok: (r) => r.status === 200 });
  else check(post("/workspace/refactor", { code: SNIPPETS.small, language: "javascript", filename: "a.js" }, "ai"), { ok: (r) => r.status === 200 || r.status === 429 || r.status === 502 });
}

// Pathological input: responses are irrelevant (400/200/slow all fine); the point is the effect on everyone else.
export function pathological() {
  http.post(`${API}/workspace/static-analysis`, JSON.stringify({ code: SNIPPETS.pathological, language: "python" }), { headers: authHeaders(), tags: { name: "pathological" }, timeout: "120s" });
}

// Independent health probe so event-loop stalls are visible even when the workload scenario backs off.
export function probe() {
  http.get(`${API}/health`, { tags: { name: "health" } });
}

export default workload;
