# Known issues

Found while investigating "dynamic analysis fails sometimes" and "PDF generate/download does not work" (2026-11-23).
The C# sandbox crash (PR #24) and the .NET banner noise are fixed and not listed here.

Evidence level for each item:

- **Verified**: reproduced, with the cause confirmed.
- **Observed**: seen happening, cause not established.
- **Code reading**: inferred from the source, not run.

Severity: **High** blocks a core flow, **Medium** gives wrong or misleading results, **Low** is polish or a hardening gap.

| # | Area | Issue | Severity | Evidence |
|---|------|-------|----------|----------|
| 1 | Repo analysis | Every repo analysis can fail at the clone step (git "dubious ownership") | High | Verified |
| 2 | Repo analysis | Dynamic test stage mis-scores out-of-memory kills and swallows its own errors | Medium | Code reading |
| 3 | Snippet sandbox | Intermittent 48s stall on a C# run | Medium | Observed |
| 4 | PDF export | The reported PDF failure was not reproduced; the export gives no progress feedback | Medium | Observed |
| 5 | Reports | "Generate Report" produces JSON in S3, not a PDF, and was not exercised | Medium | Code reading |
| 6 | Snippet sandbox | A tight synchronous output loop aborts with exit 134 and no explanation | Low | Verified |
| 7 | Workspace UI | Misleading "connection seems slow" toast during a normal 30s timeout | Low | Observed |
| 8 | Workspace UI | Previous results stay on screen under a new error | Low | Observed |
| 9 | Auth | Session cookie is not HttpOnly | Low | Code reading |
| 10 | Dev environment | Frontend listens on IPv6 only on Windows | Low | Verified |
| 11 | Dev environment | Three sandbox image tags are kept, only one is used | Low | Verified |
| 12 | Tests | ioredis "Unhandled error event" noise when Redis is down | Low | Observed |

---

## 1. Repo analysis fails at the clone step (git "dubious ownership")

**Where:** `ACQUIRE_SCRIPT` in `backend/src/infrastructure/sandbox/docker-sandbox.ts`, and `acquireRepository` in `repo-acquisition.ts`.

**Symptom:** The analysis goes `QUEUED`, then `FAILED` within seconds with "We couldn't download this repository", even for a small public repo. The same message is shown for unrelated failures.

**Cause:** The host creates `<workspace>/repo` and bind-mounts the workspace into the container, where the sandbox user is uid 10001. On Docker Desktop for Windows the mount appears root-owned. `git clone` succeeds, but `git rev-parse HEAD` then fails with `fatal: detected dubious ownership in repository at '/workspace/repo'`. The script redirects the output to `.ecqs-meta/commit` without checking the exit status and goes on to `touch acquired`, so the commit file is empty. `acquireRepository` then throws `commit SHA was not captured`, which `friendlyFailureReason` turns into the download message. The same mismatch should occur on Linux whenever the host user that creates the workspace folder is not uid 10001.

**Reproduce:** `acquireRepository({ analysisId, sourceUrl })` for any public repo, or run the clone and `git rev-parse HEAD` in `ecqs-dynamic-sandbox:3` with a bind-mounted empty directory.

**Suggested fix:** In `ACQUIRE_SCRIPT`, use `git -c safe.directory='*' rev-parse HEAD`, check its exit status, and exit non-zero (printing a marker) if it fails. Add a test that the script fails loudly rather than writing an empty commit file. Consider giving "could not record the commit" its own message.

## 2. Dynamic test stage mis-scores failures and swallows errors

**Where:** `backend/src/infrastructure/sandbox/dynamic-test-detector.ts`, `backend/src/workers/dynamic.worker.ts`. This is from reading the code; I did not run it against a real repo.

- **Out-of-memory kill becomes "not detected".** `npm ci` plus `npm test` run in a 512 MB, 1 CPU container. If the process is killed (exit 137), no `TEST_STATE` line is printed and `parseDynamicTestOutput` returns `NOT_DETECTED`. That is treated as "no tests found", not as a failure, so the project gets the neutral score.
- **Timeouts score 0.** A slow install that hits the 120s limit is `TIMEOUT`, which `dynamic.worker.ts` scores as 0 (same as a failing test). This depends on install speed and network, so the same repo can score differently between runs.
- **Pip errors are hidden.** `pip install -q pytest >/dev/null 2>&1` discards all output, so a failed install shows up as a test `FAIL`.
- **Worker errors vanish.** Every error in the worker is caught into `{ error }`. The analysis is never marked failed and the user sees no reason.

**Suggested fix:** Treat exit 137 as its own state (for example `OOM`) with a reason shown to the user. Report install failures separately from test failures. Surface worker errors.

## 3. Intermittent 48s stall on a C# run

**Where:** `runInSandbox` hang handling in `docker-sandbox.ts`.

**Symptom:** One C# compile-error run returned `exitCode: null, timedOut: true` after 48s. Six repeats were normal (5–12s). Expected behavior: `timeout -k 5s 30s` ends the container by about 35s. The 48s figure is the 30s limit plus the 15s hang grace, so the container's own `timeout` did not exit in time.

**Notes:** Peak memory was about 170 MB of 512 MB, so memory is not the cause. A C# run uses 6–9s of CPU on the 1-CPU cap, so it is sensitive to host contention. The cause is not established.

**Next step:** Log container events and `docker stats` when a run hits the hang path. Check whether Docker Desktop is slow to stop containers under load.

## 4. PDF export: reported failure not reproduced, no progress feedback

**Where:** `frontend/app/composables/usePdfExport.ts` (html2canvas 1.4.1 and jsPDF 4.2.1).

**Tested in a browser and working:**

| Page | Result |
|------|--------|
| Workspace static run (history detail) | valid 5-page, 2 MB PDF in about 8s |
| Workspace comparison run | valid 308 KB PDF in about 12s |
| `/docs` | 9.8 MB PDF in about 45s |

**Not tested:** the repo-analysis Results page (`analyses/[id]/results.vue`) and the analysis Report page, which need a completed repo analysis (blocked by issue 1).

**Problem:** There is no progress indicator on single-page exports, and a long export (docs: about 45s) is indistinguishable from "nothing happened". Failures show only as the toast "Couldn't create the PDF" and a `PDF export failed` console error.

**Suggested fix:** Show a busy state on the button and a progress or "Preparing PDF…" toast. Ask the reporter which page and what they saw, and capture the console error.

## 5. "Generate Report" produces JSON, not a PDF, and was not exercised

**Where:** `backend/src/modules/reporting/reporting.service.ts`, `frontend/app/pages/analyses/[id]/report.vue`.

`generateReport` writes a JSON file to S3 (`reports/<analysisId>/<id>.json`) and the page links to a presigned URL labelled "Download Report". Anyone expecting a PDF from this button gets a JSON file. It also requires working AWS credentials for the configured bucket, and a bad key or missing bucket surfaces as a generic error. I did not run it, because it writes to a real bucket.

**Suggested fix:** Decide whether the button should produce the PDF (reuse the client export) or be relabelled as a data export. Add a clear message for S3 configuration errors.

## 6. A tight synchronous output loop aborts with exit 134 and no explanation

**Where:** `runInSandbox` flood handling in `docker-sandbox.ts` (`FLOOD_BYTES`, 5 MB).

`while(true) process.stdout.write("a".repeat(100000))` makes node abort (exit 134) before the 5 MB flood guard fires, so the result has `timedOut: false`, an exit code, and no explanatory line. Realistic floods (a Python print loop, an async JavaScript loop) are stopped correctly with "output exceeded 5 MB".

**Suggested fix:** Add a message for exit 134 (abort, usually out of memory), like the existing one for exit 137.

## 7. Misleading "connection seems slow" toast

**Where:** `frontend/app/components/GlobalLoading.vue`.

After about 5s of any request, the toast says "Still working… your connection seems slow." A dynamic analysis that legitimately runs to the 30s sandbox timeout shows it too, which blames the user's network for normal behavior.

**Suggested fix:** Use neutral wording ("Still working…"), or only mention the connection when the request has actually stalled.

## 8. Previous results stay on screen under a new error

**Where:** `frontend/app/pages/workspace/compare.vue` (`dynamicResults`).

After a failed dynamic run (dropped connection or server error), the earlier run's result panels remain visible under the new error message, so it looks like the old output belongs to the failed run. Observed in the browser; I did not trace why the results are not cleared for the failing side.

**Suggested fix:** Clear or visibly mark the stale result for a side when its new run starts or fails.

## 9. Session cookie is not HttpOnly

**Where:** `frontend/app/stores/auth.ts` (`useCookie("ecqs.auth")`).

The cookie has `SameSite=Strict`, `Secure` outside dev, and a 1h `Max-Age`, but it is set from client-side code and so cannot be HttpOnly. Any script on the page (for example through XSS) can read the JWT.

Tampering is handled correctly: every altered token (flipped payload or signature, swapped payload with the old signature, `alg: none`, stripped, truncated, garbage) gets 401 from the API and a redirect to `/login` from the frontend.

**Suggested fix:** Set the cookie from the backend or a Nuxt server route with `HttpOnly`.

## 10. Frontend listens on IPv6 only on Windows

The Nuxt dev server bound to `[::1]:3002` only, so `http://127.0.0.1:3002` refuses connections while `http://localhost:3002` works in a browser. Tools that use 127.0.0.1 (curl, scripts) fail with no obvious reason. (The backend answered on 127.0.0.1; I did not check `[::1]`.)

**Suggested fix:** Set the Nuxt dev server host explicitly (for example `--host 127.0.0.1`) or document using `localhost`.

## 11. Stale sandbox images

`docker images` shows `ecqs-dynamic-sandbox` tags `:latest`, `:2` and `:3`, listed at about 3.7–3.8 GB each (layers are shared, so real disk use is lower). Only `:3` is used (`SANDBOX_IMAGE` in `docker-sandbox.ts`). The tag-bump comment in that file explains the policy but nothing removes old tags.

**Suggested fix:** Document `docker rmi` for old tags, or prune them on the warm-up step.

## 12. ioredis "Unhandled error event" noise in tests

Running `vitest run src/infrastructure/sandbox` prints `[ioredis] Unhandled error event: AggregateError` (seen under `workspace-reaper.test.ts`). The tests still pass. Cause not investigated; the tests should not need a live Redis connection, or should attach an error handler.
