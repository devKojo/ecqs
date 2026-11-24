// Scenario 6: AI paths (refactor, compare).
//   -e AI_MODE=mock  (default) backend must run with the LLM stubbed; stresses the app, not Groq.
//   -e AI_MODE=real  small run against the real Groq key; the 8k tokens/min limit is the ceiling, so keep it at <=3 VUs.
// 429/502/503 are counted as "AI unavailable" (rate metric), not as hard failures, in real mode.
import http from "k6/http";
import { check, sleep } from "k6";
import { Rate } from "k6/metrics";
import { SMOKE, SNIPPETS, post, sla, merge } from "./lib.js";

const REAL = __ENV.AI_MODE === "real";
const unavailable = new Rate("ai_unavailable");
if (REAL) http.setResponseCallback(http.expectedStatuses({ min: 200, max: 299 }, 429, 502, 503));

export const options = SMOKE
  ? { vus: 1, iterations: 1 }
  : {
      scenarios: REAL
        ? { ai: { executor: "constant-vus", vus: 3, duration: "5m", gracefulStop: "90s" } }
        : { ai: { executor: "ramping-vus", startVUs: 0, stages: [{ duration: "1m", target: 20 }, { duration: "3m", target: 50 }, { duration: "1m", target: 0 }] } },
      thresholds: merge(REAL ? sla.aiReal : sla.aiMock, REAL ? { ai_unavailable: ["rate<0.10"] } : sla.errors(0.01)),
    };

export default function () {
  const src = { code: SNIPPETS.small, language: "javascript", filename: "a.js" };
  const a = post("/workspace/refactor", src, "ai");
  unavailable.add([429, 502, 503].includes(a.status));
  check(a, { "refactor ok": (r) => r.status === 200 || (REAL && [429, 502, 503].includes(r.status)) });
  const b = post("/workspace/compare", { sourceA: src, sourceB: { ...src, code: SNIPPETS.medium.slice(0, 3000) } }, "ai");
  unavailable.add([429, 502, 503].includes(b.status));
  check(b, { "compare ok": (r) => r.status === 200 || (REAL && [429, 502, 503].includes(r.status)) });
  sleep(REAL ? 10 : 1);
}
