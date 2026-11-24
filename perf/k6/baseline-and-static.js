// Scenarios 1 (baseline reads) and 3 (static workspace analysis).
//   k6 run perf/k6/baseline-and-static.js            (full)
//   k6 run -e SMOKE=1 perf/k6/baseline-and-static.js (1 VU, 30s)
import http from "k6/http";
import { check, sleep } from "k6";
import { API, SMOKE, SNIPPETS, pick, get, post, sla, merge } from "./lib.js";

export const options = SMOKE
  ? { vus: 1, duration: "30s" }
  : {
      scenarios: {
        baseline: {
          executor: "ramping-vus", exec: "baseline", startVUs: 0,
          stages: [{ duration: "1m", target: 100 }, { duration: "3m", target: 200 }, { duration: "1m", target: 0 }],
        },
        static: {
          executor: "ramping-arrival-rate", exec: "staticAnalysis", startRate: 1, timeUnit: "1s",
          preAllocatedVUs: 50, maxVUs: 200,
          stages: [{ duration: "1m", target: 5 }, { duration: "3m", target: 25 }, { duration: "1m", target: 0 }],
        },
      },
      // /health gets a looser bound than the plain SLA: it is the event-loop starvation probe while static runs.
      thresholds: merge(sla.reads, sla.static, sla.errors(0.01), { "http_req_duration{name:health}": ["p(95)<600"] }),
    };

export function baseline() {
  check(http.get(`${API}/health`, { tags: { name: "health" } }), { "health 200": (r) => r.status === 200 });
  check(get("/projects", "projects"), { "projects 200": (r) => r.status === 200 });
  check(get("/workspace-history", "history"), { "history 200": (r) => r.status === 200 });
  sleep(1);
}

export function staticAnalysis() {
  const code = pick([SNIPPETS.small, SNIPPETS.small, SNIPPETS.medium]);
  check(post("/workspace/static-analysis", { code, language: "javascript" }, "static"), { "static 200": (r) => r.status === 200 });
}

export default function () { baseline(); staticAnalysis(); }
