# ECQS performance SLAs (proposed standard)

No SLAs existed in the repo. These are industry-standard tiers (web API p95/p99 latency, error budget) adapted to what the
code does: fast DB-backed reads, bcrypt auth, in-process static analysis, a Docker container per dynamic run (30s hard
limit), and an LLM behind a hard Groq rate limit. They are the pass/fail thresholds in `perf/k6/lib.js`. Review and adjust
them with the team; change the numbers in `lib.js` only, and keep this table in sync.

Load basis: **100 concurrent users** (normal peak) for reads, and the stated concurrency for heavy paths. Single backend
instance, 4 vCPU / 8 GB, Postgres and Redis on the same host.

| Tier | Endpoints | p95 | p99 | Error rate |
|---|---|---|---|---|
| Health | `GET /health`, `/config` | 100 ms | 300 ms | < 0.1% |
| Reads / CRUD | projects, workspace-history, weight-profiles, evaluations result | 300 ms | 800 ms | < 1% |
| Auth | login / register (bcrypt, 10 rounds) | 800 ms | 1.5 s | < 1% (429 excluded) |
| Static analysis | `POST /workspace/static-analysis` (typical snippet, 20 concurrent) | 2 s | 5 s | < 1% |
| Uploads | `POST /workspace/uploads` (≤ 200 KB file) | 3 s | 6 s | < 1% |
| Dynamic analysis | `POST /workspace/dynamic-analysis` (8 concurrent) | 15 s | 35 s | < 5% |
| AI (stubbed LLM) | refactor, compare | 1 s | 3 s | < 1% |
| AI (real Groq) | refactor, compare (≤ 3 concurrent) | 30 s | 60 s | < 10% (documented Groq limit) |

System-level objectives:
- Availability during test: ≥ 99.5% of requests non-5xx in the mixed workload.
- Isolation: `/health` p95 stays under 600 ms while static analysis runs at peak (event-loop starvation guard).
- Soak (2–4 h at 70% of peak): memory growth under 10%/hour, zero orphaned sandbox containers, no error-rate drift.
- Resilience: a pathological input must not push `/health` p95 above 2 s, and the API recovers within 60 s of a
  Postgres restart.
- Repeatability: two identical runs within 10% on p95.

Out of scope: repo-analysis pipeline (submissions and queue workers).
