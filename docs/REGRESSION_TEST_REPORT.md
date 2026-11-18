# ECQS End-to-End Regression Test Report

| | |
|---|---|
| **Date** | 2026-11-18 |
| **Build under test** | `main` @ `69e7ef6` (+ 4 untracked WIP files in `backend/src/modules/traceability/`) |
| **Environment** | Windows 11, Node 22, Postgres 16 + Redis 7 (docker compose), backend `:3000`, worker, Nuxt dev `:3002`, Docker sandbox available, LLM key configured, S3 configured |
| **Scope** | Static gates, backend unit suite, live API E2E (86 checks), live browser E2E (Chrome), cross-checked against `docs/TEST_CASES.md` |
| **Scripts** | API script used: `e2e-api.mjs` (scratchpad; reproduction snippets below) |

## 1. Summary

| Area | Result |
|---|---|
| Backend lint (`eslint src`) | PASS, 0 problems |
| Frontend lint (`eslint .`) | PASS, 0 problems |
| Backend type-check (`tsc --noEmit`) | **FAIL**: 6 errors, all in the 4 *untracked* traceability files (BUG-07) |
| Backend unit tests (vitest) | 757 / 758 pass; 1 flaky (BUG-08) |
| Frontend tests | none exist; root `npm test` fails (BUG-09) |
| Live API E2E | 86 checks: 75 pass, 11 flagged → **5 genuine defects**, 3 design-intent / observations, 3 test-script errors (see §3) |
| Live UI E2E | Register, route guard, dashboard, paste/compare/static analysis, trace, history, verify page, weight profiles, logout: PASS. Responsive: not executable (see §5) |

**No feature regressions in the core analysis pipeline** (static analysis, compare, trace + verify, history, weight profiles, SSRF protection, upload limits, tenant isolation of runs/profiles/traces all behave as specified). The defects are concentrated in the **users/auth surface** and in build hygiene.

## 2. Defects found (ranked)

### BUG-01 · HIGH (security/privacy) — User directory is readable without authentication
- `GET /api/users` and `GET /api/users/:id` have **no `requireAuth`** (`backend/src/modules/users/users.routes.ts:16-17`). Only `/me*` are guarded. `app.use` mounts the router with no global guard.
- **Repro:** `curl localhost:3000/api/users` (no token) → `200`, JSON array of every account's id, email, createdAt. Verified live: 19 accounts returned, including real-looking addresses.
- Related: the UI page `/admin/users` (`frontend/app/pages/admin/users.vue`) is guarded by `auth` only: any signed-in user sees every account's email. There is no role model, so "admin" is a name only.
- **Fix:** minimum: `usersRouter.use(requireAuth)` and remove (or role-gate) `GET /` and `GET /:id`; add `role` to `User` and a `requireAdmin` middleware if the admin page must stay; otherwise delete `admin/users.vue`. Add a route test "401 without token" (existing `users.routes.test.ts` is the place).

### BUG-02 · MEDIUM (regression) — `fullName` is lost on session restore / `PATCH /users/me` cannot update it
- Migration `20261004120000_add_user_full_name` and register/login return `fullName`, but `users.types.ts` `UserDTO` and `users.service.ts` `toDTO` omit it, so `GET /api/users/me` returns `{id,email,createdAt}` only. `AuthUser.fullName: string` in `frontend/app/stores/auth.ts:6` therefore becomes `undefined` after any page reload (store rehydrates from `/users/me`).
- `updateUserSchema` is `{email}` required, so `PATCH /users/me {"fullName":"X"}` → `400 "Email is required"`; the name can never be changed. 
- The UI never displays the name anyway: the sidebar header uses `email.split("@")[0]` (`frontend/app/layouts/app.vue:67`), so a collected field is effectively dead.
- **Fix:**
  ```ts
  // users.types.ts
  export const updateUserSchema = z.object({
    email: z.string().trim().toLowerCase().email().optional(),
    fullName: z.string().trim().min(1).max(100).regex(FULL_NAME_PATTERN).optional(),
  }).refine(v => v.email || v.fullName, "Nothing to update");
  export interface UserDTO { id: string; email: string; fullName: string; createdAt: Date }
  // users.service.ts toDTO: add fullName: user.fullName
  ```
  and in `layouts/app.vue` show `auth.user?.fullName || email.split("@")[0]`.

### BUG-03 · MEDIUM (security) — No brute-force protection on login/register
- 25 consecutive wrong-password `POST /api/auth/login` → 25× `401`, never `429`. `express-rate-limit` is installed but used only for uploads. bcrypt cost makes it slower, not safe. Also `POST /auth/register` is unthrottled (account spam; the user table is public via BUG-01).
- **Fix:** `rateLimit({ windowMs: 15*60e3, limit: 10, keyGenerator: ip+email, standardHeaders: true })` on `/auth/login`, a looser one on `/auth/register`; add `app.set("trust proxy", …)` as needed.

### BUG-04 · LOW-MEDIUM (reliability/UX) — Cold dynamic analysis blocks for minutes with no feedback
- First `POST /workspace/dynamic-analysis` took **220 s** (sandbox image pull) for `export function add(){}`; the same call afterwards takes ~0.4 s. The HTTP request is held open for the whole pull; browsers/proxies will time out and the user sees a generic failure.
- **Fix:** pre-pull sandbox images at worker/API boot (or `docker compose` init step) and expose readiness via `/api/config`; if an image is missing return `503 SandboxUnavailable` quickly with "preparing environment, retry shortly" and pull in the background.

### BUG-05 · LOW — Misleading status/message for oversize request bodies
- Body > 1 MB returns `400 "…limited to 200,000 characters per source."` (`shared/http-errors.ts`). Should be `413`, and the message is wrong for non-source endpoints (weight profiles, auth, etc.).
- **Fix:** return `status: 413` and a generic "request body too large (max 1 MB)"; keep the 200,000-char message for the Zod `codeSchema` path only.

### BUG-06 · LOW (routing) — `/workspace` returns a 404 page
- The nav link points to `/workspace/compare`; there is no `pages/workspace/index.vue`. Anyone typing/bookmarking `/workspace` (the name used in `TEST_CASES.md`'s header and the docs) hits "We couldn't find that page" and Vue Router warns `VUE_ROUTER_R0004`.
- **Fix:** `pages/workspace/index.vue` with `navigateTo("/workspace/compare", { replace: true })` or a `routeRules` redirect in `nuxt.config.ts`.

### BUG-07 · MEDIUM (build hygiene) — `tsc` fails because of un-committed traceability files
`environment.ts`, `redaction.ts`, `source-snapshot.ts`, `trace.types.ts` are untracked WIP and are out of sync with each other:
```
environment.ts: 'CORE_RULES' not exported from eslint-analyzer; 'OWASP_PATTERN_SET_VERSION' not exported from owasp-patterns
redaction.ts: trace.types has no MAX_EVIDENCE_ITEMS / EvidenceItem / EvidenceKind
source-snapshot.ts: trace.types has no SourceSnapshotRecord
```
They are not imported by the running app (dev server and tests are unaffected), but `npm run build` (`tsc -p`, used by the backend Dockerfile) will fail as soon as they are committed or if the tree is built as-is. **Fix:** finish/commit them together with the exports they need (`export const CORE_RULES`, `export const OWASP_PATTERN_SET_VERSION`, and the missing types), or move them out of `src/` until ready. Add `tsc --noEmit` to CI.

### BUG-08 · LOW (test flakiness) — `workspace-cleanup.test.ts` "releases the workspace once retries are exhausted"
Fails under the full parallel run (`promise resolved "undefined" instead of rejecting`), passes 3/3 in isolation. The handler fires `releaseWorkspace` with `void`, and the test waits a fixed `setTimeout(10)`. **Fix:** poll with `vi.waitFor(async () => expect(fs.access(dir)).rejects.toThrow())` (or have the handler return/await the promise for testability).

### BUG-09 · LOW (tooling) — Root `npm test` always fails
Root script runs `npm run test --workspace=frontend`, but `frontend/package.json` has no `test` script, so CI-style `npm test` errors after the backend passes, and the frontend has **zero** automated tests. **Fix:** add `vitest` + `@nuxt/test-utils` with smoke tests for auth store/middleware and `safeRedirect`, or drop the frontend from the root script until then.

## 3. Findings reviewed and *not* counted as defects

| Check | Observation | Verdict |
|---|---|---|
| WP-11 unknown `weightProfileId` → 200 | Service intentionally falls back to default and reports `resolution.reason` | By design (documented in code) |
| HIS-06 soft-deleted run still `GET`-able by id | UI has a "Recently deleted" view and restore flow, so id access is required | By design; consider hiding from analytics (already excluded) |
| WP-05 duplicate profile names allowed | No uniqueness rule in spec | Observation: consider a unique `(userId,name)` constraint to avoid confusing the profile picker |
| REF-01 returns `201` | Test assumed `200` | Test-script assumption |
| URL-01 / MSC | wrong sample URL / my fixture name contained a digit | Test-script errors (retested; URL fetch of GitHub raw & blob URLs works) |

## 4. UX observations (no functional break)

1. **Trace "✗" for *not measured* defaults.** In a normal static run the trace header reads `✓ 28 ✗ 2` and AGGREGATE shows red ✗ on `architecture`/`testing` ("fixed 100 · not measured"). That is honest scoring, but red crosses read as test failures. Use a neutral "n/m" / amber marker and keep ✗ for verification failures.
2. **Compare creates extra history rows.** One *Compare* click produced 1 comparison + 2 new static rows, so 3 user actions showed as 5 runs; dashboard "Total activity" inflates accordingly. Consider tagging compare-derived statics (`parentRunId`) and hiding them from the main list/analytics.
3. **Scoring leniency.** Source A (hard-coded password, `eval`, string-concatenated SQL) scores **73.7 "GOOD"**, because Architecture (fixed 100) and Testing (fixed 70) are not measured and prop the score up. Consider capping the label (e.g. no "GOOD" with any HIGH-severity security finding) or showing a prominent warning.
4. **Nav flicker.** The *Projects* link/sidebar entry appears on first paint then disappears once the feature flag loads (visible between screenshots). Load flags before render or default to hidden.
5. **Filename not updated on language detection.** Editors show "AUTO (JAVASCRIPT)" but the file name stays `source_a.txt`, which is what history lists too.
6. **Registration form**: empty submit flags name/email but not password/terms until interacted with.
7. **Dev-mode only:** the first workspace load after Vite re-optimised dependencies failed with "Failed to fetch dynamically imported module" and a 404 page; a reload fixed it. Not a production issue.

## 5. Coverage vs `docs/TEST_CASES.md`

| Feature | Status | Evidence |
|---|---|---|
| Login / route protection (LGN-01…05) | **Pass** (LGN-06 pass: signed-in `/login` redirects) | API + UI |
| Signup (SGN-01…07, pw rules) | **Pass** | API 12 checks; UI empty-form + success |
| Signin / Logout | **Pass** | login case-insensitive, no user enumeration, logout clears session |
| Dashboard | **Pass** | counts/avg/latest update after runs |
| Workspace paste + static analysis (JS/TS/Py/Java/Go) | **Pass** | clean 95.5 vs insecure 72.5–73.7; syntax errors handled without 500 |
| Dynamic analysis | **Pass** (JS, Python); cold-start issue BUG-04 | |
| Code refactor | **Pass** (API; LLM returned suggestions in 2.4 s) | UI refactor button not exercised |
| Compare sources + result + trace | **Pass** | winner, deltas, trace 9/9 verified |
| Weighting profiles (CRUD, default, ownership) | **Pass** | 10/10 API; UI list renders 5 profiles summing to 100% |
| Upload file / ZIP / URL | **Pass** file + size cap (UPL-02), URL incl. SSRF block (7 vectors); ZIP + drag-drop UI **not executed** | |
| Workspace history (list, page, analytics, soft delete, restore, purge, isolation) | **Pass** | |
| Trace verify / export / verify page | **Pass** | |
| Responsive layout | **Blocked**: browser window resize did not change the viewport in this harness (`innerWidth` stayed 1920) | needs manual device check |
| Documentation pages | Not executed (routes exist: `/docs`, `/docs/repo-analysis`) | |
| Repo analysis (Projects/Submissions) | Feature-flagged off; redirect to dashboard works as designed | |

## 6. Recommended fix order
1. BUG-01 (close the user-listing hole) → 2. BUG-03 (login throttle) → 3. BUG-02 (fullName) → 4. BUG-07 (build) → 5. BUG-04 → 6. BUG-05/06/08/09.
Add API regression tests for 1–3 (401 on `/users`, 429 after N logins, `/users/me` includes `fullName`, `PATCH` name-only).

## 7. Test data / cleanup
The E2E run created ~15 throw-away accounts (`e2e.*@example.com`, `*@e.com`, `ui.tester@example.com`) and their runs/profiles in the dev database; delete as needed. Docker postgres/redis were started for the run.

## 8. Fix status (branch `fix/regression-e2e-findings`)

| Bug | Status |
|---|---|
| BUG-01 user directory | **Fixed**: `GET /users` and `/users/:id` removed, router guarded by `requireAuth`, `admin/users` page deleted; test asserts 401/404 |
| BUG-02 fullName | **Fixed**: DTO returns `fullName`, `PATCH /users/me` accepts name and/or email, header shows the full name |
| BUG-03 login throttle | **Fixed**: 10 failed logins / 15 min per IP+email (successes not counted), register 20 / h per IP; test added |
| BUG-04 cold dynamic run | **Fixed (mitigated)**: root cause is the sandbox image *build* on first use; API now builds it at boot (`warmSandboxImage`) |
| BUG-05 oversize body | **Fixed**: 413 with accurate message |
| BUG-06 `/workspace` 404 | **Fixed**: redirects to `/workspace/compare` |
| BUG-07 tsc / untracked WIP | **Not changed**: those four files are someone's in-progress work; finish or commit them with the missing exports |
| BUG-08 flaky cleanup test | **Fixed**: `vi.waitFor` instead of a fixed sleep |
| BUG-09 root `npm test` | **Fixed**: root script runs backend tests only (no frontend tests exist yet) |
| §4 UX items | Not changed (need product/design decisions) |

Verification: backend 761/761 tests, eslint clean (backend + frontend), live API re-run 81/86 with the 5 remaining being the by-design / test-assumption items in §3.
