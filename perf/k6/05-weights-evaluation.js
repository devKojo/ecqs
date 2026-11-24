// Scenario 5: DB-bound paths: weight-profile CRUD and (optionally) evaluation result reads.
// Set -e EVAL_ANALYSIS_ID=<id of an already COMPLETED analysis owned by the setup users> to include result reads.
// Repo analysis is not run; only pre-existing data is read. Ownership is per user, so the id must belong to the token used.
import http from "k6/http";
import { check } from "k6";
import { SMOKE, authHeaders, API, get, sla, merge } from "./lib.js";

const EVAL_ID = __ENV.EVAL_ANALYSIS_ID;

export const options = SMOKE
  ? { vus: 1, iterations: 3 }
  : {
      scenarios: { db: { executor: "ramping-vus", startVUs: 0, stages: [{ duration: "1m", target: 50 }, { duration: "3m", target: 100 }, { duration: "1m", target: 0 }] } },
      thresholds: merge(sla.weights, sla.errors(0.01)),
    };

const W = { ms: 0.2, ais: 0.2, ss: 0.2, ts: 0.15, ds: 0.15, ps: 0.1 };

export default function () {
  const h = { headers: authHeaders(), tags: { name: "weights" } };
  const c = http.post(`${API}/weight-profiles`, JSON.stringify({ name: `perf-${__VU}-${__ITER}`, weights: W }), h);
  check(c, { "create 2xx": (r) => r.status >= 200 && r.status < 300 });
  const id = c.status < 300 ? c.json("id") ?? c.json("data.id") : null;
  check(get("/weight-profiles", "weights"), { "list 200": (r) => r.status === 200 });
  if (id) {
    check(http.patch(`${API}/weight-profiles/${id}`, JSON.stringify({ description: "perf" }), h), { "patch 200": (r) => r.status === 200 });
    check(http.del(`${API}/weight-profiles/${id}`, null, h), { "delete 2xx": (r) => r.status >= 200 && r.status < 300 });
  }
  if (EVAL_ID) check(get(`/evaluations/${EVAL_ID}/result`, "weights"), { "result 200": (r) => r.status === 200 });
}
