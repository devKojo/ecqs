# Repo Analysis

"Repo Analysis" is the full-repository submission pipeline — as distinct from the
[Workspace](../frontend/app/pages/workspace/compare.vue) flow, which analyzes pasted/uploaded snippets
directly with no repo cloning. This doc covers what it does, how it's scoped, and where its AI token
cost actually comes from.

## 1. Lifecycle

```
POST /api/submissions
  → Submission row created (projectId, sourceUrl)
  → Analysis row created (status: QUEUED)
  → job enqueued on "ecqs-static-analysis" queue
        │
        ▼
static.worker.ts   (status → PROCESSING)
  clones repo, runs static signals + ESLint + OWASP + secrets + OSV CVE checks
  writes AnalysisResult(kind: "static") + Metric rows
  enqueues "ecqs-dynamic-analysis"
        │
        ▼
dynamic.worker.ts
  clones repo again, runs `npm test` (Node projects only) in a sandboxed container
  writes AnalysisResult(kind: "dynamic") + Metric row
  enqueues "ecqs-ai-analysis"
        │
        ▼
ai.worker.ts
  clones repo again, takes a smaller sample, makes ONE LLM call (see §3)
  writes AnalysisResult(kind: "ai") + Metric rows
  status → ANALYSIS_COMPLETE
```

Each stage is a separate BullMQ job/worker (`backend/src/workers/{static,dynamic,ai}.worker.ts`),
chained by each stage enqueueing the next on completion. This all happens **asynchronously** — the
`POST /submissions` call returns immediately with `status: QUEUED`; the frontend polls/reloads to see
`ANALYSIS_COMPLETE`.

A **separate, later step** — `POST /api/evaluations` (`evaluation.service.ts:51`) — reads the
already-computed `Metric` rows for an analysis and produces the `Evaluation` + `ECQSScore` (the score
shown on the dashboard). It requires `status` to be `ANALYSIS_COMPLETE` or `COMPLETED`, and **does not
re-run any of the three workers or the LLM** — re-scoring the same analysis against a different weight
profile is a pure re-weighting of existing metrics, essentially free.

Data model (`backend/prisma/schema.prisma`): `Project` → `Submission` → `Analysis` → (`AnalysisResult`,
`Metric`) → `Evaluation` → `ECQSScore`. This is a completely separate model tree from `WorkspaceRun`
(the Workspace flow's table) — no relation between the two.

## 2. Scope and coverage

Every stage clones the repo independently (`git clone --depth 1`) inside a disposable Docker sandbox
container (`backend/src/infrastructure/sandbox/docker-sandbox.ts`) — nothing touches the host
filesystem, and containers are removed after each run.

**Static analysis sample** (`collectStaticAnalysisSample`, `docker-sandbox.ts:185-212`):
- Up to **40 files**, sorted alphabetically, matching a fixed extension allowlist: `.ts .tsx .js .jsx
  .py .java .go .c .h .cpp .cc .cxx .hpp .hxx .cs`, plus manifests (`package.json`, `requirements.txt`,
  `pom.xml`, `go.mod`, `*.csproj`) for the OSV.dev CVE check.
- `node_modules/`, `.git/`, and any `*.test.*`/`*.spec.*` file excluded.
- Each file truncated to **20,000 bytes**; total sample output capped at **400KB**.
- What runs against it: ESLint findings, OWASP pattern scan, secret detection, duplication/function-length
  (maintainability), doc coverage, architecture signals (coupling, god-class candidates, circular deps),
  cyclomatic complexity, test-to-code ratio, error-handling/logging coverage, and OSV dependency CVE
  lookups for any detected manifest.

**Dynamic analysis**: only runs `npm test --if-present` for Node projects with a `package.json`; any
other project type short-circuits to `UNSUPPORTED_PROJECT_TYPE` with no test execution. 120s timeout,
512MB memory cap, no network beyond the initial clone... actually network stays enabled here (`npm
install`/`npm ci` need it) but the container is otherwise isolated (128 PID limit, 1 vCPU).

**AI sample** (`collectSourceSample`, `docker-sandbox.ts:150-171`) — a *separate, smaller* sample than
the static one: up to **25 files** (extension list: `.ts .tsx .js .jsx .py .go .rb .java .md
package.json`), each truncated to **4,000 bytes**, total capped at **60KB**.

So: static analysis is repo-wide-ish (40 files, full-ish content, every language the static extractors
support) and much cheaper than an LLM call; the AI review only ever sees a much smaller 25-file/4KB-each
slice, deliberately kept small because it's the expensive part.

## 3. AI token usage — where the cost actually is

**One LLM call per submission** (after the merge described below), made in
`backend/src/infrastructure/ai/code-review-chain.ts` via `reviewCodeWithArchitecture()`, called from
`ai.worker.ts`. Model: `openai/gpt-oss-120b` via Groq (`ChatGroq`, `LLM_MODEL` env override available).
No prompt caching configured on the client.

**Before the fix in this doc's companion change**: this was **two sequential calls** —
`reviewCode()` (quality score/summary/strengths/concerns) and `assessArchitecture()`
(god-class/fat-controller/etc. anti-pattern detection) — each sent the **identical** ~60KB sample in
its own prompt, with its own system prompt and its own structured-output schema. Same input, sent
twice, for two independent pieces of output.

**After the fix**: `reviewCodeWithArchitecture()` merges both into **one** call with one system prompt
(asking for both a quality review *and* an architectural review) and one Zod schema with a nested
`architecture` field alongside the original `score`/`summary`/`strengths`/`concerns` fields. Same
information, ~half the prompt tokens and half the round-trips per submission, because the 60KB sample
is only transmitted once.

**Trade-off**: previously, if `assessArchitecture` failed but `reviewCode` had already succeeded, the
worker degraded gracefully — kept the review, zeroed out anti-patterns. With one merged call, a failure
now fails both together (retryable errors still trigger a BullMQ job retry, as before; non-retryable
errors now zero out the whole AI stage instead of just the architecture half). This is judged an
acceptable trade for the token savings, since a single LLM call succeeding-or-failing-together is the
inherent nature of one structured-output request.

**Compared to the Workspace flow**: `refactorSnippet`/`compareSnippets` (same file) send only the
pasted file(s)' full content directly — no repo clone, no sampling step. They're cheaper per call
purely because their input is smaller (one or two files vs. a 25-file sample), not because of any
different efficiency technique. Repo Analysis's per-submission AI cost was never really about input
size (already capped at 60KB) — it was the accidental duplication of that input across two calls, which
the merge above removes.

## Further efficiency ideas not yet implemented

- **Prompt caching**: Groq/the underlying model may support prompt caching for the system prompt or
  repeated sample content across retries — not currently configured.
- **Skip AI stage on identical re-submission**: there's no dedup/hash check on `sourceUrl` + commit —
  resubmitting the same repo re-clones and re-reviews from scratch every time.
- **Static-signal gate**: could skip the LLM call entirely for submissions where static analysis
  already found nothing sampleable (`NO_SAMPLEABLE_FILES`) — this is already handled (see
  `ai.worker.ts`'s early-exit on that condition), so no further action needed there.
