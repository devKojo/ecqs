# Live-stack regression suites

End-to-end and edge-case checks that run against a **running** backend (real Postgres, Redis, Docker sandbox, and,
for the AI suite, the real LLM). They complement `npm test` (fast unit tests with mocks) and are **not** run by it.

| Suite | File | Needs | Time | What it covers |
|---|---|---|---|---|
| `api` | `api.mjs` | backend | ~1 min | auth, route protection, users, workspace, weight profiles, compare, SSRF, history/trace, size limits |
| `dynamic` | `dynamic.mjs` | backend + Docker | ~1 min | sandbox isolation and limits (network, secrets, fs, memory, pids, timeout, output flood), exit codes, every language, encodings, concurrency |
| `static` | `static.mjs` | backend | ~3 min | hostile/odd input, scale and ReDoS, secrets masking, determinism, trace integrity, syntax-error scoring |
| `ai` | `ai.mjs` | backend + LLM key | ~10 min | AI refactor and comparison: output contract, prompt injection, rate limit, AI-down behaviour (opt-in: `--ai`) |

## Run

```bash
docker compose up -d postgres redis
# Terminal 1: the API. AUTH_REGISTER_LIMIT stops the register limiter (20/h/IP) blocking repeated runs.
AUTH_REGISTER_LIMIT=1000 npm run dev:backend
# Terminal 2:
npm run e2e --workspace=backend            # api + dynamic + static
npm run e2e:ai --workspace=backend         # also the AI suite (spends LLM quota; paced for an 8k tokens/min cap)
npm run e2e --workspace=backend -- static  # a single suite
```

Environment: `API` (default `http://localhost:3000/api`), `E2E_REPORT_DIR` (write a JSON result file per suite),
`BAD_KEY_API` (optional; a second backend started with `PORT=3010 LLM_API_KEY=invalid` enables the "AI is down" cases).

Each suite registers its own throw-away accounts (`e2e.*@example.com`) and leaves them in the dev database: use a
local/dev DB, never production.

## Reading results

`PASS` / `FAIL` as usual. `KNOWN` is a defect that is understood but not fixed (the reason is printed); it does not fail
the run. When a `KNOWN` case starts passing it prints `FIXED`: remove its marker. Exit code is non-zero only for `FAIL`.

Current known issue: `D41` (C# snippets) fails because .NET's NuGet first-run step needs a named mutex that the read-only
sandbox root filesystem blocks.

## Adding a case

Use `check(id, description, passed, detail, { known })` from `lib.mjs`. Prefer asserting the **contract** (status code,
shape, bound) over exact text from the LLM or the sandbox.
