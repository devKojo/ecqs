# ECQS performance tests

Pass/fail thresholds are the SLAs in [SLAs.md](SLAs.md), encoded in `k6/lib.js`. Repo analysis (submissions and queue
workers) is out of scope.

## Prerequisites
- Install [k6](https://k6.io/docs/get-started/installation/) (`winget install k6`).
- A running stack: `npm run docker:up`, then the backend built from `dist` (`npm run build -w backend && npm start -w backend`).
- Backend env: raise `AUTH_REGISTER_LIMIT` and `AUTH_LOGIN_LIMIT` (e.g. 100000) so setup and scenario 2 are not rate limited.
- For AI scenarios, either stub the LLM in the backend or use a real `LLM_API_KEY` with `AI_MODE=real`.

## Setup
```bash
node perf/setup-users.mjs 50      # writes perf/users.json (git-ignored). Use >= the VU count for uploads.
```
Set `API=...` for a non-default backend. Add `-e SMOKE=1` to any k6 command to validate the script (1 VU, short).

## Scenarios
| # | Script | Command |
|---|---|---|
| 1, 3 | `k6/baseline-and-static.js` | `k6 run perf/k6/baseline-and-static.js` |
| 2 | `k6/02-auth-burst.js` | `k6 run perf/k6/02-auth-burst.js` |
| 4 | `k6/04-dynamic.js` | `node perf/check-containers.mjs; k6 run perf/k6/04-dynamic.js; node perf/check-containers.mjs` |
| 5 | `k6/05-weights-evaluation.js` | `k6 run [-e EVAL_ANALYSIS_ID=<id>] perf/k6/05-weights-evaluation.js` |
| 6 | `k6/06-ai.js` | `k6 run [-e AI_MODE=real] perf/k6/06-ai.js` |
| 7 | `k6/07-uploads.js` | `k6 run perf/k6/07-uploads.js` (needs S3 or MinIO) |
| 8 | `k6/08-mixed.js` | `k6 run perf/k6/08-mixed.js` |
| 9 | `k6/08-mixed.js` | `k6 run -e MODE=soak -e SOAK_HOURS=2 perf/k6/08-mixed.js` |
| 10 | `k6/08-mixed.js` | `k6 run -e MODE=resilience perf/k6/08-mixed.js`, then `Restart-Service postgresql-x64-18` at minute 6 |

Order: smoke each → 1, 2 → 3-7 → 8 → 9, 10. Run baseline twice and compare (variance must be < 10%).

## During runs
Watch `docker stats`, Postgres `pg_stat_activity`, and backend memory (`Get-Process node`). For event-loop lag, run the
backend once with `node --cpu-prof dist/index.js`. Record host CPU/RAM and Docker limits in the report.

## Status
Written but not yet executed (k6 not installed on the authoring machine); expect to adjust fixtures and response-shape
assumptions on the first smoke run. Known assumptions: weight-profile create returns `id` (or `data.id`); static
analysis accepts `{code, language}`; uploads use multipart field `file`.
