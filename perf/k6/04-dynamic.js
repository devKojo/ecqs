// Scenario 4: dynamic snippet analysis. Each request spawns a Docker container with no server-side concurrency cap.
// Watch `docker stats` and `docker ps` in parallel; leaked containers = failure. Needs the sandbox image built.
import { check, sleep } from "k6";
import { SMOKE, SNIPPETS, post, sla, merge } from "./lib.js";

export const options = SMOKE
  ? { vus: 1, iterations: 2 }
  : {
      scenarios: {
        dynamic: { executor: "ramping-vus", startVUs: 0, gracefulStop: "60s",
          stages: [{ duration: "1m", target: 2 }, { duration: "2m", target: 4 }, { duration: "2m", target: 8 }, { duration: "2m", target: 16 }, { duration: "1m", target: 0 }] },
      },
      thresholds: merge(sla.dynamic, sla.errors(0.05)),
    };

export default function () {
  const js = post("/workspace/dynamic-analysis", { code: SNIPPETS.small, language: "javascript" }, "dynamic");
  check(js, { "js 200": (r) => r.status === 200 });
  const py = post("/workspace/dynamic-analysis", { code: SNIPPETS.python, language: "python" }, "dynamic");
  check(py, { "py 200": (r) => r.status === 200 });
  sleep(1);
}
