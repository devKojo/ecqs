// Scenario 2: auth burst (bcrypt is CPU-bound). 429s from the rate limiter are expected and excluded from failures.
// Backend needs AUTH_REGISTER_LIMIT / AUTH_LOGIN_LIMIT raised, otherwise this mostly measures the limiter.
import http from "k6/http";
import { check } from "k6";
import { API, SMOKE, PASSWORD, users, sla, merge } from "./lib.js";

http.setResponseCallback(http.expectedStatuses({ min: 200, max: 299 }, 429));

export const options = SMOKE
  ? { vus: 1, duration: "20s" }
  : {
      scenarios: {
        login: { executor: "ramping-arrival-rate", exec: "login", startRate: 2, timeUnit: "1s", preAllocatedVUs: 50, maxVUs: 200,
          stages: [{ duration: "1m", target: 10 }, { duration: "3m", target: 40 }, { duration: "1m", target: 0 }] },
        register: { executor: "ramping-arrival-rate", exec: "register", startRate: 1, timeUnit: "1s", preAllocatedVUs: 20, maxVUs: 100,
          stages: [{ duration: "1m", target: 3 }, { duration: "3m", target: 10 }, { duration: "1m", target: 0 }] },
      },
      thresholds: merge(sla.auth, sla.errors(0.01)),
    };

const json = { headers: { "content-type": "application/json" } };

export function login() {
  const u = users[Math.floor(Math.random() * users.length)];
  const r = http.post(`${API}/auth/login`, JSON.stringify({ email: u.email, password: PASSWORD }), { ...json, tags: { name: "login" } });
  check(r, { "login 200 or limited": (x) => x.status === 200 || x.status === 429 });
}

export function register() {
  const email = `perf.reg.${__VU}.${__ITER}.${Date.now()}@example.com`;
  const r = http.post(`${API}/auth/register`, JSON.stringify({ fullName: "Perf Tester", email, password: PASSWORD }), { ...json, tags: { name: "register" } });
  check(r, { "register ok or limited": (x) => (x.status >= 200 && x.status < 300) || x.status === 429 });
}

export default function () { login(); register(); }
