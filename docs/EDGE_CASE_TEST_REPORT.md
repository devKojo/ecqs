# Edge-Case Test Report: Dynamic Analysis, Static Analysis, AI Refactor, Comparison

Date: 2026-11-18 · Build: branch `fix/regression-e2e-findings` (includes PR #17 fixes) · Method: live API against the real stack (Postgres, Redis, Docker sandbox, Groq LLM). Cases target behaviour *outside the happy path*: resource exhaustion, sandbox escape, malformed/hostile input, encodings, scale, concurrency, failure of dependencies.

| Suite | Cases | Pass | Fail | Real defects |
|---|---|---|---|---|
| Dynamic analysis | 58 | 51 | 7 | 5 (several cases share a root cause) |
| Static analysis | 51 | 48 | 3 | 3 (+ 3 observations from passing cases) |
| AI refactor + Comparison (one paced run, incl. LLM-down cases) | 53 | 52 + 1 test artifact (history list cap; re-verified: a compare adds exactly 3 rows) | 0 | 0 (observations only; the provider rate limit dominates) |

## Defects, ranked

### E-01 · HIGH · Any signed-in user can freeze the whole API with a ~40 KB payload (ReDoS-like CPU DoS)
`POST /workspace/static-analysis` with code `password="` followed by quote characters:

| input (`password=` + N `"` characters) | time |
|---|---|
| N = 2 000 | 0.2 s |
| N = 10 000 | 3.5 s |
| N = 20 000 | 13.4 s |
| N = 40 000 | **79.6 s** |

(Quadratic: doubling N roughly quadruples the time.)

While it ran, `GET /api/health` did not answer for 41 s: the work is synchronous, so Node's single event loop is blocked for every user. Profiling: tree-sitter parse of 20 000 adjacent string nodes took 6.2 s, and `parent.childForFieldName` over those nodes another 2.5 s (quadratic on very wide nodes), all inside `detectSecrets` / `hasCredentialLikeName` (`infrastructure/signals/security-signals.ts`) and the parser. Registration is open, so this is unauthenticated-in-practice.
**Fix:** (1) run parse/analysis in a `worker_threads` pool with a hard per-job timeout (kill the worker → 422 "too complex to analyse"); (2) set a parse budget (`parser.setTimeoutMicros`) and cap string-node count / line length before scanning (e.g. refuse lines > 20 k chars or > 5 k string literals per file); (3) cache `parent.text`-style lookups outside the per-node loop; (4) add a per-user concurrency limit on analysis endpoints.

### E-02 · HIGH · C, C++ and Go snippets can never run in Dynamic Analysis
Docker mounts `tmpfs` as `noexec` unless `exec` is given, but `docker-sandbox.ts` assumes the opposite (comment: "noexec is deliberately absent"). Results: C `exit 126 … ./snippet_bin: Permission denied`, C++ same, Go `fork/exec …/exe/snippet: permission denied` after 30 s. (D33, D34, D35, D38; a C infinite loop reports `timedOut=false` for the same reason.)
**Verified fix:** add `exec` to both tmpfs mounts (`"rw,exec,nosuid,size=64m,uid=10001"` for `/workspace` and `/tmp`). In raw Docker with those options C returns `exit=7` as expected and Go prints `go ok`; with the current options C fails with Permission denied. The sandbox stays read-only (root fs), network-less, cap-dropped, non-root (uid 10001); `exec` on a size-capped tmpfs only lets the user's own binary run inside the box. Add a regression test per compiled language.

### E-03 · MEDIUM · C# snippets fail in the sandbox
`dotnet run` aborts in .NET first-run config: `IOException … 'NuGet-Migrations'` (named mutex creation) even with `exec` tmpfs and `DOTNET_SKIP_FIRST_TIME_EXPERIENCE`. The SDK is installed in the image; the read-only rootfs/shared-memory setup is the likely cause (named mutexes need a writable `/tmp/.dotnet`/`/dev/shm`). Not root-caused. Try `--tmpfs /dev/shm`, `DOTNET_gcServer=0`, or pre-running `dotnet new console` during image build to prime the first-use sentinel and NuGet migration state; add a test.

### E-04 · MEDIUM · Source > ~96 KB cannot be dynamically analysed although the advertised limit is 200 000 chars
Code is passed as a base64 `CODE_B64` environment variable; Linux caps a single env string at 128 KB, so 180–200 k chars fail with `exec /usr/local/bin/docker-entrypoint.sh: argument list too long` (exit 255, returned as a normal "run").
**Fix:** write the code into the container with `container.putArchive` (tar) before start, or split it across several `CODE_B64_n` vars joined in the script. Until then reject > ~90 k chars with a clear 400.

### E-05 · MEDIUM · Code containing a NUL byte is analysed but silently not saved
`\u0000` in code makes Postgres reject the JSONB (`22P05 unsupported Unicode escape sequence`). The best-effort save swallows it: response is 200 with `runId: null`, `audit.status: "NON_DURABLE"`; the run never reaches History/Trace (static, dynamic and compare). Reproduced for `static-analysis`, `dynamic-analysis` and `compare`.
**Fix:** strip or escape `\u0000` in `saveWorkspaceRun` (store the source as escaped text, `code.replace(/\u0000/g, "\\u0000")`) or reject NUL with a 400 up front; surface "not saved" in the UI.

### E-06 · MEDIUM · Plain-text secrets are returned in the static-analysis response
`security.secrets[].snippet` contains the full literal (e.g. the entire GitHub token; private-key text). The Trace correctly redacts (verified: trace + export don't contain it) but the response and the stored run result don't. A GitHub-token-shaped value is also classed only "High-Entropy String", not a named format.
**Fix:** mask in `detectSecrets` (`ghp_a1B2…[redacted]`, keep first/last 4), and use the same redaction for the stored result.

### E-07 · LOW-MEDIUM · Static analysis response is unbounded
20 000 lint violations → **36 000 findings, 4.1 MB, 14.6 s**. **Fix:** cap findings (e.g. 500, plus `truncated: true` and per-rule counts).

### E-08 · LOW-MEDIUM · Misleading "timed out" for OOM/SIGKILL
A memory bomb is killed in 6.7 s with exit 137, but the result says `timedOut: true` and appends "[Execution timed out after 30s]" (137 is treated as a timeout code). Self-`SIGKILL` likewise. The UI shows a red "timed out". **Fix:** treat only 124 as timeout (or 137 only when elapsed ≥ limit); otherwise report "killed (out of memory or signal)".

### E-09 · LOW · Unsupported-language dynamic runs are persisted as runs
`language: "ruby"` returns `200 {supported:false}` **and** saves a history row + trace (D59); `"javascript "` (trailing space) is treated as unsupported (static analysis also rejects `" javascript "`). **Fix:** `trim()` language in the Zod schemas; for unsupported return the 400 `UnsupportedLanguage` the other three endpoints use (or at least don't save).

### E-10 · LOW · Scoring honesty for code that does not parse
`function (` (syntax error) scores **94.25 "Excellent"** vs 95.5 for valid code; whitespace-only code scores 95.5; comparing broken A vs valid B gives a delta of only −1.2. The audit block does say `scoreStatus: INCOMPLETE`, `measuredWeightShare: 0.65`, but the headline label ignores it. **Fix:** cap the interpretation when the file doesn't parse (e.g. max "Fair") or show "Not scored: syntax error".

### E-11 · LOW · AI suggestion contract is not enforced server-side
Across two identical runs the AI returned `before` text that was **not** verbatim in the source in one run (6/7), and ordering "most severe first" was violated (HHHMMLM). Both are promised by the prompt but not checked. **Fix:** after parsing, drop (or flag) suggestions whose `before` isn't found in the submitted code, and sort by severity before returning.

## Observations (no change required, but worth a decision)
- **Provider rate limit is the real ceiling for AI features.** The Groq on-demand tier here is 8 000 tokens/min; a burst of 6 concurrent refactors produced 5×502. The API answers a friendly 502 "AiUnavailable" (good, no internals leaked), but it is a 502 with no `Retry-After`; a 429 + retry hint, per-user queueing and a short result cache would feel far better.
- **Truncation is silent.** Only the first 6 000 chars go to the LLM; a bug placed after that point is never reviewed (R07), and the response has no `truncated` indicator. Compare/Refactor on a 200 k-char file succeed in ~2.5 s because of this. Show "Only the first 6,000 of N characters were reviewed".
- **Code, including any secrets, is sent verbatim to a third-party LLM.** Consider a notice and/or secret-masking before the AI call (the Trace already has a redaction layer).
- **API-level language aliases** (`js`, `c++`, `c#`) are rejected with 400; only canonical keys (`cpp`, `csharp`, …) work. Fine for the UI; consider aliases for API users.
- **Compare writes 3 history rows** (2 static + 1 compare) per click (confirmed).
- **Unknown `weightProfileId` / another user's profile** falls back to the default with an explanatory reason and leaks nothing (good).

## What held up (selected)
- **Sandbox isolation:** network blocked, no app secrets in env (no `LLM_API_KEY`, `JWT_SECRET`, `DATABASE_URL`), root fs read-only (`EROFS`), tmpfs filled → `ENOSPC`, no docker socket, runs as uid 10001, host paths invisible, fork bomb stopped by the pids limit at 125 forks, FD exhaustion `EMFILE`, memory bomb killed in 6.7 s, 5 MB output truncated to 10 k chars, infinite loop/flood/`sleep 40` stop at the 30 s limit (≈34 s wall), shell-metacharacter/heredoc payloads inert, no leaked containers, 8 concurrent runs isolated and correct.
- **Static analysis:** 9 languages handle syntax errors without 500; deep nesting (20 000 brackets) and 200 k unmatched braces return in < 1 s; CRLF/BOM/unicode/null bytes do not crash; deterministic scores and hash roots; 20 concurrent runs in 0.6 s; trace verifies for broken-code and secret runs; trace/export redact secrets; prototype-pollution keys rejected; malformed ids/bodies → 400.
- **AI refactor / compare:** invalid LLM key → friendly 502, no key/provider text leaked, **no history rows or orphan static runs written**; static analysis works with the LLM down; prompt injection in code did not change suggestions, **comparison winner is score-based and cannot be flipped by injected text**; swap symmetry holds exactly (A/33.1 ↔ B/−33.1); identical sources tie; invalid bodies → 400; other users' runs/profiles not accessible.

## Suggested fix order
E-01 (DoS) → E-02 (compiled languages) → E-04/E-05 (limits & durability) → E-06 (secret masking) → E-03, E-07…E-11.

## Fix status (branch `fix/edge-case-findings`)

| ID | Status | What changed |
|---|---|---|
| E-01 DoS | **Fixed** | tree-sitter parse now has a time budget (default 3 s, `PARSE_BUDGET_SECONDS`); a source that exceeds it is refused with `422 SourceTooComplex` instead of running for a minute. The parser is reset after an abandoned parse so later requests are unaffected. Residual: the request that trips the budget still blocks the event loop for up to the budget (3 s); moving analysis to a worker pool is the next step if that matters. |
| E-02 compiled languages | **Fixed** | tmpfs mounts now `exec`; C/C++/Go run. |
| E-03 C# | **Not fixed** (marked `KNOWN` in the suite) | Narrowed down: .NET named mutexes fail on the read-only root filesystem (NuGet restore and first-run migrations); not caused by `/tmp` noexec, `/dev/shm`, `DOTNET_CLI_HOME`, or first-run state. Works with a writable root filesystem, which would weaken isolation, so it was left alone. |
| E-04 > 96 KB source | **Fixed** | Code travels in `CODE_B64_0..n` chunks of 100 KB; verified with a 200,000-char source. |
| E-05 NUL byte | **Fixed** (as a 400) | NUL in code or filename is rejected up front (binary content), matching the upload path; filenames are also capped at 255 chars. |
| E-06 secrets in response | **Fixed** | `security.secrets[].snippet` is masked (`"ghp_…R8[redacted, 40 chars]"`). |
| E-07 unbounded findings | **Fixed** | At most 500 findings returned; `findingsTruncated {total, shown}` is set and shown in the UI; the score still uses all of them. |
| E-08 OOM labelled as timeout | **Fixed** | 137 is a timeout only if the limit elapsed; otherwise the output says the process was killed, most likely for memory, and `timedOut` is false. |
| E-09 unsupported dynamic language / trimming | **Fixed** | Language is trimmed in all four schemas; an unsupported dynamic language still returns `supported:false` but is no longer saved as a run. |
| E-10 broken code labelled Excellent | **Fixed** (label) | A syntax error caps the label at "Fair" and adds `ecqs.caveat` (shown in the UI). The numeric score is unchanged so the trace's formula check still holds. |
| E-11 AI contract | **Fixed** | Suggestions whose `before` is not in the source are dropped and the list is sorted most severe first, server-side. |
| Go cold start (new finding) | **Fixed** | Go rebuilt the standard library on every run (23-26 s of the 30 s limit). A pre-compiled cache is baked into the sandbox image (tag `:3`) and copied into the run's tmpfs: ~4.5 s. |

Regression coverage: 23 new unit tests (parse budget, chunked transport, masking, schemas, syntax-error label, findings cap, AI normalisation) and the live-stack suites in `backend/e2e/` (`npm run e2e`, `npm run e2e:ai`).

**Found while building the AI regression suite (E-12, fixed):** code containing a raw control character other than NUL (for example `\u0001`) made the model copy it into its JSON answer, which was then invalid JSON, so the refactor/compare request failed with a deterministic 502 for that source. Control characters (except tab, CR, LF) are now sent to the model as visible `\uXXXX` escapes; verified live (refactor 201, compare 200).

Known issue kept in the suite: `D41` (C#), see E-03.
