// Scenario 7: uploads proxied to S3. The server limits uploads to 20/min per user, so VUs are spread over many users
// (needs at least as many users in users.json as VUs) and 429s are expected and excluded from failures.
// Requires S3 configured (or MinIO/LocalStack via S3_ENDPOINT). Without S3 the endpoint returns a clean 5xx.
import http from "k6/http";
import { check, sleep } from "k6";
import { API, SMOKE, SNIPPETS, tokenFor, sla, merge } from "./lib.js";

http.setResponseCallback(http.expectedStatuses({ min: 200, max: 299 }, 429));

export const options = SMOKE
  ? { vus: 1, iterations: 2 }
  : {
      scenarios: { upload: { executor: "ramping-vus", startVUs: 0, stages: [{ duration: "1m", target: 10 }, { duration: "3m", target: 30 }, { duration: "1m", target: 0 }] } },
      thresholds: merge(sla.upload, sla.errors(0.01)),
    };

const small = http.file(SNIPPETS.small, "a.js", "text/javascript");
const big = http.file(SNIPPETS.large.slice(0, 190000), "big.js", "text/javascript"); // just under the 200 KB cap

export default function () {
  const files = [small, small, big];
  const f = files[__ITER % files.length];
  const r = http.post(`${API}/workspace/uploads`, { file: f }, { headers: { authorization: `Bearer ${tokenFor()}` }, tags: { name: "upload" } });
  check(r, { "upload ok or limited": (x) => (x.status >= 200 && x.status < 300) || x.status === 429 });
  sleep(3.5); // stays near the 20/min/user ceiling
}
