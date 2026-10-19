# ECQS Platform — Technical Documentation

| | |
|---|---|
| **Product** | ECQS — Enterprise Code Quality Signal (the "CodeLens" platform) |
| **Document version** | 1.0 |
| **Date** | 2026-10-19 |
| **Audience** | Engineers maintaining the platform, reviewers evaluating the methodology, researchers who want to reproduce or critique the scores |
| **Pipeline versions** | analysis 1.0.0 · sampling 1.0.0 · metric 1.0.0 · weight 1.0.0 |
| **Companion documents** | [`CodeLens_Technical_Specification.md`](../CodeLens_Technical_Specification.md) (design intent), [`docs/repo-analysis.md`](repo-analysis.md) (repo pipeline notes), [`docs/TEST_CASES.md`](TEST_CASES.md) (manual test register) |

> **How to read this document.** Every statement about behaviour was checked against the source code, and
> file paths are given so you can verify it. Where the original specification describes something the code
> does **not** do, this document says so explicitly (see [§6.9](#69-specification-vs-implementation)).
> The academic references in [§15](#15-references) support the *ideas* behind each formula; they do **not**
> show that the ECQS score as a whole has been validated. See [§14](#14-validity-limitations-and-future-work).

---

## Table of contents

1. [Overview](#1-overview)
2. [System architecture](#2-system-architecture)
3. [Data model](#3-data-model)
4. [Source acquisition and the Workspace](#4-source-acquisition-and-the-workspace)
5. [Analysis system design](#5-analysis-system-design)
6. [The ECQS methodology](#6-the-ecqs-methodology)
7. [Weighting profiles](#7-weighting-profiles)
8. [Refactor feature](#8-refactor-feature)
9. [Comparison feature](#9-comparison-feature)
10. [History and dashboard analytics](#10-history-and-dashboard-analytics)
11. [Frontend architecture](#11-frontend-architecture)
12. [Security design](#12-security-design)
13. [Testing and quality assurance](#13-testing-and-quality-assurance)
14. [Validity, limitations and future work](#14-validity-limitations-and-future-work)
15. [References](#15-references)
16. [Appendices](#16-appendices)

---

## 1. Overview

ECQS turns source code into a **single 0–100 quality score** plus the evidence behind it. It has two
entry points that share one scoring engine:

| Flow | Input | Execution | Persistence |
|---|---|---|---|
| **Workspace** | Pasted code, an uploaded file, a ZIP entry, or a fetched URL — up to two sources (A and B) | Synchronous HTTP request/response | `WorkspaceRun` rows (per user, soft-deletable) |
| **Repo Analysis** *(feature-flagged)* | A Git repository URL | Asynchronous: three chained BullMQ workers, then an evaluation step | `Submission → Analysis → Metric → Evaluation → ECQSScore` |

Capabilities:

- **Static analysis** — ESLint rules (JS/TS), AST-based signals (complexity, duplication, function length,
  documentation, coupling, reliability), OWASP-style pattern scanning, secret detection, dependency CVE lookup.
- **Dynamic analysis** — runs the snippet in a locked-down Docker sandbox and reports output, exit code and timeout.
- **ECQS score** — a weighted composite of six component scores (§6), re-weightable with **weighting profiles** (§7).
- **Refactor** — an LLM proposes up to ten independent fixes, which the user reviews as git-style conflict blocks (§8).
- **Comparison** — pairwise comparison of two sources: deterministic ECQS scores for both plus an LLM verdict (§9).
- **History & dashboard** — every run is saved, can be reopened, soft-deleted and restored; the dashboard aggregates scores (§10).

### 1.1 Design principles

1. **Deterministic first, LLM second.** All numbers in the ECQS score come from deterministic code. The LLM
   contributes text (explanations, verdicts, suggestions) — and, in repo analysis only, two inputs
   (`aiQualityScore`, `aiAntiPatternCount`) described in §6.3.
2. **One scoring engine.** The Workspace and Repo Analysis both call `scoring.service.ts`, so a snippet's
   score is computed exactly like a repository's.
3. **Re-weighting is free.** Weighting profiles only change the final weighted sum; they never re-run analysis (§7.4).
4. **Fail visibly.** Errors are translated into readable messages (§11.4), and every long operation shows progress.
5. **Isolation by default.** Untrusted code only ever runs in a network-less, resource-limited container (§12).

---

## 2. System architecture

### 2.1 Context diagram

```mermaid
flowchart LR
    U[User's browser] -->|HTTPS · JSON · Bearer JWT| FE[Nuxt 4 frontend<br/>:3002]
    FE -->|REST /api| API[Express API<br/>:3000]
    API --> PG[(PostgreSQL 16)]
    API --> RD[(Redis 7)]
    API --> S3[(S3 bucket<br/>workspace-uploads/)]
    API -->|dockerode| SBX[[Docker sandbox<br/>ecqs-dynamic-sandbox]]
    API -->|LangChain · structured output| LLM{{LLM provider<br/>Groq · openai/gpt-oss-120b}}
    API -->|HTTPS| OSV{{OSV.dev}}
    API -->|safe-fetch · public hosts only| WEB{{GitHub · GitLab · Bitbucket raw files}}
    RD <--> WK[BullMQ workers<br/>static · dynamic · ai]
    WK --> PG
    WK --> SBX
    WK --> LLM
    WK --> OSV
```

### 2.2 Runtime processes

| Process | Command | Role |
|---|---|---|
| Frontend | `npm run dev:frontend` (Nuxt dev server, port 3002) | SSR + SPA, calls the API from the browser |
| API | `npm run dev:backend` (`ts-node-dev`, port 3000) | All HTTP endpoints; runs Workspace analysis in-process |
| Worker | `npm run dev:worker` | Consumes the three BullMQ queues for Repo Analysis |
| PostgreSQL | `docker compose` (host port 5433) | Primary store |
| Redis | `docker compose` (host port 6380) | BullMQ job store |

`npm run dev` starts infrastructure and all three Node processes together via `concurrently`.

### 2.3 Technology stack

| Layer | Technology | Notes |
|---|---|---|
| Frontend | Nuxt 4.5, Vue 3.5, Pinia, Tailwind CSS | State in Pinia; the session is a cookie so SSR can guard routes |
| Editor | CodeMirror 6 (+ language packs) | Syntax highlighting, search, inline diagnostics, conflict-marker decorations |
| Charts / PDF | Chart.js via `vue-chartjs`; `html2canvas` + `jsPDF` | Radar and trend charts; client-side PDF export |
| API | Node.js, Express, `helmet`, `cors`, `zod` | Validation with Zod; centralised error handler |
| ORM | Prisma 5 | PostgreSQL |
| Queue | BullMQ on Redis | 3 attempts, exponential back-off (5 s) per queue |
| AST | Tree-sitter | One grammar per language, wrapped by `LanguageProfile` |
| Linting | ESLint (`Linter` API) + `@typescript-eslint/parser` | JS/TS/JSX/TSX only |
| Sandbox | Docker via `dockerode` | Image `ecqs-dynamic-sandbox:latest` (Node 20, JDK, Maven, Python, Go, gcc/g++, .NET) |
| LLM | LangChain `ChatGroq`, model `openai/gpt-oss-120b` (override with `LLM_MODEL`) | Zod structured output |
| Storage | AWS S3 (or any S3-compatible via `S3_ENDPOINT`) | Uploaded files and ZIPs |
| Auth | JWT (1 h), `bcryptjs` (10 rounds) | |

### 2.4 Backend module map

```
backend/src
├── app.ts                 Express app, routers, central error handler
├── index.ts               HTTP listener
├── modules/               One folder per feature: routes → controller → service (+ zod types)
│   ├── auth/              register, login, requireAuth middleware
│   ├── users/ projects/ submissions/   repo-analysis ownership chain
│   ├── analysis/          analysis status and detail
│   ├── evaluation/        turns stored Metric rows into an ECQS score
│   ├── scoring/           ECQS formula, normalisation map, MCI/TDRI/PRI
│   ├── weight-profiles/   per-user weighting profiles
│   ├── workspace/         static, dynamic, refactor, compare, fetch-source, uploads
│   ├── workspace-history/ saved runs and analytics
│   ├── reporting/         report generation (S3)
│   └── config/            feature flags exposed to the client
├── infrastructure/
│   ├── parsing/           Tree-sitter parser + LanguageProfile per language
│   ├── signals/           complexity, maintainability, documentation, reliability, architecture, security, testing
│   ├── security/          OWASP pattern scanner, OSV client
│   ├── static-analysis/   ESLint wrapper
│   ├── sandbox/           Docker runner, repo acquisition, workspace paths/cleanup/reaper
│   ├── sampling/          repo sampler, hotspot scoring, seeded PRNG, repo-wide scan
│   ├── ai/                LLM chains (review, refactor, comparison)
│   ├── net/               SSRF-safe fetch
│   ├── storage/           S3 client
│   ├── database/ redis/ email/
├── queues/                BullMQ queue definitions
├── workers/               static, dynamic, ai workers
└── shared/                feature flags, pipeline versions, HTTP error helpers
```

### 2.5 Request handling conventions

- **Layering:** `routes` (wiring, `requireAuth`) → `controller` (parse input with Zod, map domain errors to HTTP) → `service` (logic).
- **Authentication:** every router except `/api/auth` and `/api/config` applies `requireAuth`, which verifies a
  `Bearer` JWT and sets `req.user = { sub, email }`.
- **Ownership:** resources are scoped by `req.user.sub`. A resource owned by someone else behaves exactly like one
  that does not exist (**404**, never 403), so identifiers cannot be probed.
- **Errors:** `app.ts` converts failures into JSON `{ error: "<readable sentence>", code?, details? }`:
  - `ZodError` → **400** with a sentence such as *"Code is too long: at most 200,000 characters allowed"* (`shared/http-errors.ts`).
  - Malformed JSON → **400**; oversize body (> 1 MB) → **413**.
  - Anything unexpected → **500** with a generic message (details only in server logs).
- **Rate limiting:** uploads only — 20 per minute per user (`express-rate-limit`), returning **429**.

### 2.6 Configuration (environment variables)

| Variable | Purpose |
|---|---|
| `DATABASE_URL`, `REDIS_URL` | Data stores |
| `PORT` | API port (default 3000) |
| `JWT_SECRET` | Signs/verifies session tokens (required) |
| `LLM_API_KEY`, `LLM_MODEL` | LLM access and model override |
| `AWS_REGION`, `S3_BUCKET`, `S3_ROOT`, `S3_ENDPOINT` | Upload storage |
| `SANDBOX_TIMEOUT_SECONDS` (default 120) | Repo-level sandbox limit |
| `SANDBOX_SNIPPET_TIMEOUT_SECONDS` (default 30) | Workspace snippet limit |
| `SANDBOX_MEMORY_MB` (default 512) | Sandbox memory cap |
| `REPO_ANALYSIS_ENABLED` | Enables the repo-analysis flow and its UI |
| `NUXT_PUBLIC_API_BASE` | Frontend → API base URL (default `http://localhost:3000/api`) |

### 2.7 Version stamps

`shared/pipeline-versions.ts` defines `ANALYSIS_VERSION`, `SAMPLING_VERSION`, `METRIC_VERSION`,
`WEIGHT_VERSION` (`1.0.0` each, except `METRIC_VERSION`, which is **`1.1.0`**). They are written onto `Analysis`, `Evaluation` and `ECQSScore` rows so that
"same commit + same versions ⇒ same sample and score" is auditable. Bump `METRIC_VERSION` whenever
`signal-category-map.ts` changes a formula. `1.1.0` added the `apiHazardPenalty` security metric (§5.2.7, §6.3); because it
joins the Security average, scores computed under `1.0.0` are not directly comparable with `1.1.0` scores.

---

## 3. Data model

```mermaid
erDiagram
    User ||--o{ WorkspaceRun : "userId"
    User ||--o{ AnalysisConfiguration : "userId (weight profiles)"
    User ||--o{ Project : "ownerId"
    Project ||--o{ Submission : projectId
    Submission ||--o{ Analysis : submissionId
    Analysis ||--o{ AnalysisResult : "kind: static|dynamic|ai"
    Analysis ||--o{ Metric : "name,value"
    Analysis ||--o{ Evaluation : "weights snapshot"
    Analysis ||--o{ ECQSScore : "score, breakdown, MCI, TDRI, PRI"
    Analysis ||--o{ Report : s3Key
```

| Model | Purpose | Notable fields |
|---|---|---|
| `User` | Account | `email` (unique, stored lower-case), `passwordHash` (bcrypt) |
| `WorkspaceRun` | One saved Workspace action | `kind` (`static`/`dynamic`/`compare`/`refactor`), `sourceA`/`sourceB` (JSON: filename, language, code), `result` (JSON), `deletedAt` (soft delete) |
| `AnalysisConfiguration` | A weighting profile | `weights` (JSON), `isDefault`, `userId` |
| `Analysis` | One repo analysis | `status` (`QUEUED → PROCESSING → ANALYSIS_COMPLETE → EVALUATING → COMPLETED` / `FAILED`), `repositoryCommit`, `coverage`, version stamps |
| `Metric` | A raw signal value | `(analysisId, name, value)` — the input to scoring |
| `Evaluation` / `ECQSScore` | Result of scoring | `weights` snapshot, `score`, `breakdown`, `mci`, `tdri`, `pri`, version stamps |

Design notes:

- `Metric` rows are **append-only evidence**; `ECQSScore` is derived from them, so a score can be recomputed
  under a different profile without touching the analysis (§7.4).
- `Evaluation.weights` stores the *numeric weights actually used*, so historical scores remain interpretable
  even if the profile is later edited or deleted.
- The Workspace flow has no relation to the repo-analysis tables.
- Migration `20261018120000_add_weight_profile_user_id` added per-user ownership to profiles (§7.2).

---

## 4. Source acquisition and the Workspace

The Workspace (`/workspace/compare`) is two editors (Source A and Source B) with an input-mode selector,
analysis actions, a results area and a comparison/refactor drawer.

### 4.1 Input modes and limits

| Mode | Mechanism | Limits and checks |
|---|---|---|
| **Paste** | Typing/pasting into CodeMirror | ≤ **200,000 characters** per source (UI flags and blocks actions when exceeded; server re-validates) |
| **File** | `POST /workspace/uploads` (multipart) | ≤ 200 KB; must be UTF-8 text with a known source extension; one file per drop zone |
| **ZIP** | Same endpoint, then `POST /workspace/uploads/read` | ≤ 10 MB; ≤ 1,000 listed entries; entries > 200 KB or non-text are listed as *skipped* with a reason; ≤ 4 paths per read |
| **URL** | `POST /workspace/fetch-source` | `http(s)` only; ≤ 300,000 characters; 10 s timeout; GitHub/GitLab/Bitbucket "blob" URLs are rewritten to raw URLs; **SSRF protection** (§12) |

**Upload path.** The browser posts the file to the **API**, which validates it and writes it to S3 under
`[<S3_ROOT>/]workspace-uploads/<userId>/<uuid>.<ext>`; the bucket therefore needs no CORS rule and no public access.
Listing a ZIP does not decompress entries (`fflate` filter), so a zip bomb costs nothing to list; entry paths are
normalised (`../` and absolute prefixes removed) so nothing can address outside its own prefix.

### 4.2 Language detection

`frontend/app/utils/detect-language.ts`, `detectLanguage(filename, code)`:

1. **Extension first** — if the filename has a known extension (`EXTENSION_LANGUAGE_MAP`), it wins.
2. **Marker sniffing** for snippets without a useful filename, in this order: PHP open tag → Java markers
   (`System.out.println`, `import java.`, JDK exception names…) → C# markers (`Console.WriteLine`, `using System;`) →
   C++ markers (`std::`, `template<`) → Python markers (`def f():`, `class X:`, `elif`, `from x import y`) →
   JavaScript/TypeScript markers → TypeScript-only markers (`interface X {`, `: string`).
3. **Fallback** — `highlight.js` auto-detection over a restricted language set (PHP and XML excluded because their
   grammars swallow ordinary code).

Rationale: `highlight.js` auto-detection is unreliable on short snippets (e.g. it reads `function add(a,b){…}` as CSS and
`def f():` as Ruby), so unambiguous idioms are checked first. A **manual override** pins the language until the user
resets to *Auto-detect*; replacing a side's code via upload/URL clears the previous override.

### 4.3 State persistence

`stores/workspace.ts` holds sources, results, input mode, URLs, refactor side and selected profile. It is mirrored to
`sessionStorage` (debounced 400 ms), so state survives navigation and refresh, and is cleared on logout and by
**Clear workspace** (which keeps the selected profile).

**Results are cleared when the code changes.** A result describes the exact code it was produced from, so as soon as a
side's code (or its pinned language) changes — typing, paste, file/ZIP/URL load, undo/redo, accepting a refactor — that
side's static and dynamic results and its editor markers are removed. A comparison covers both sides, so a change to
either clears it (and closes the results drawer if nothing else is in it); a refactor suggestion is cleared only by an
edit to its own side, never by the edits the refactor workflow itself makes. Opening a saved run and restoring the
session after a refresh set code and result together, so they do not clear themselves (`invalidateSide` and the
`restoringState` guard in `compare.vue`). Cleared results remain in History.

### 4.4 Actions and target selection

Static and dynamic analysis each have a target selector (*Both / Source A / Source B*); Refactor has a side
selector (default A); Compare always uses both sources. A button is disabled with an on-screen reason when its
target is empty or over the character limit.

---

## 5. Analysis system design

### 5.1 Workspace static analysis (synchronous)

```mermaid
sequenceDiagram
    participant UI as Browser
    participant API as API (workspace.controller)
    participant SVC as workspace.service.analyzeStatic
    participant DB as PostgreSQL
    UI->>API: POST /workspace/static-analysis {code, language, filename, weightProfileId?}
    API->>API: requireAuth + Zod validation (≤ 200 000 chars)
    API->>DB: resolveWorkspaceWeights(userId, profileId) → WeightMap
    API->>SVC: analyzeStatic(code, language, filename, weights)
    SVC->>SVC: ESLint (JS/TS only) → findings
    SVC->>SVC: Tree-sitter signals: complexity, duplication, function length, documentation, reliability, architecture
    SVC->>SVC: OWASP scan · secret detection · OSV lookup (manifests only)
    SVC->>SVC: buildEcqsReport → metrics → component scores → ECQS
    SVC-->>API: result {findings, security, signals, ecqs}
    API->>DB: save WorkspaceRun (best-effort, so a failure never fails the request)
    API-->>UI: 200 {…result, runId}
```

Key points:

- The snippet is wrapped as a one-file `SampledFile` (`snippet.<ext>`), the same shape the repo pipeline uses,
  so every extractor behaves identically in both flows.
- `supported: false` in the result means only **"no ESLint rules for this language"**. Tree-sitter signals,
  OWASP patterns and secret detection still run for Python, Java, Go, C, C++ and C#.
- Saving history is **best-effort**: a database hiccup returns the analysis with `runId: null` instead of failing.

### 5.2 Signal extraction engine

All AST extractors share `infrastructure/parsing` (`parseFiles` → one Tree-sitter tree per file, with a
`LanguageProfile` that names the node types for functions, classes, branches, calls, imports, strings, try-blocks
and doc comments for JS/TS/Python/Java/Go/C/C++/C#).

#### 5.2.1 Cyclomatic complexity — `complexity-signals.ts`

For each function node $f$:

$$CC(f) = 1 + \#\{\text{branch nodes and short-circuit logical operators strictly inside } f\}$$

Nested functions are **not** descended into; their branches belong to the nested function's own score. Outputs:
`avgCyclomaticComplexity` (mean over functions), `maxCyclomaticComplexity`, `functionsOverThreshold` (count with $CC > 15$).
This is McCabe's measure in its "decision points + 1" form (McCabe 1976 shows $v(G) = \pi + 1$ for structured programs).

#### 5.2.2 Function length — `maintainability-signals.ts`

`avgFunctionLength` = mean of `lineSpan(node)` (end line − start line + 1) over function nodes. Physical lines,
**including** blank and comment lines (the spec's "non-blank, non-comment" definition is not implemented).

#### 5.2.3 Duplication — `maintainability-signals.ts`

A token-shingle clone proxy:

1. For every function, take the leaf tokens in order; identifiers become `ID`, literals become `LIT`, other
   named leaf nodes keep their node type, and punctuation keeps its text. (This makes renamed clones — Type-2 — match.)
2. Slide a window of **k = 8** tokens over the stream; hash each window (SHA-1).
3. Count how many times each hash occurs across the whole sample.

$$\text{duplicationPercent} = 100 \times \frac{\sum_{h : n_h > 1} n_h}{\sum_h n_h}$$

where $n_h$ is the number of occurrences of shingle hash $h$. In words: *the share of all k-gram instances that
recur somewhere else*. This is exact-match shingling (Broder 1997; token-based clone detection as in CCFinder),
so it finds Type-1/Type-2 clones only; Type-3 near-miss clones need alignment and are **not** detected.
A single short snippet usually scores near 0 because it rarely repeats itself.

#### 5.2.4 Documentation coverage — `documentation-signals.ts`

$$\text{docCoveragePercent} = 100 \times \frac{\#\text{functions and classes with a leading doc comment/docstring}}{\#\text{functions and classes}}$$

`LanguageProfile.hasLeadingDoc` applies the language's convention (leading block comment; Python docstring).
When there are **no** declarations the value is **100**. It counts *all* functions and classes, not only
exported/public ones.

#### 5.2.5 Reliability proxies — `reliability-signals.ts` (feed PRI only)

- `errorHandlingCoveragePercent` = 100 × (files containing `await`/`.then` **and** a try-node) ÷ (files containing `await`/`.then`); 100 if no file is async.
- `loggingCoveragePercent` = 100 × (files with at least one log-like call: `console.*`, `logger.*`, `logging.*`, `log.*`, `System.out/err.*`) ÷ files.

These are file-level proxies; they do not prove a specific call is inside a specific `try`.

#### 5.2.6 Architecture — `architecture-signals.ts`

An import graph is built **within the sampled file set**. Only JS/TS/Python relative imports resolve to edges;
Java/Go imports are package paths that do not map to files, so those languages report zero coupling by design.

- `avgEfferentCoupling` = mean out-degree $C_e$; `avgAfferentCoupling` = mean in-degree $C_a$ (over files with in-edges).
- `circularDependencyCount` = number of **strongly connected components of size > 1**, found with **Tarjan's algorithm** (Tarjan 1972).
- `godClassCandidates` = classes with **LOC > 500 and > 20 methods** (the spec's third condition, WMC > 120, is not computed).

#### 5.2.7 Security signals

| Detector | File | Method |
|---|---|---|
| **Secrets** | `signals/security-signals.ts` | Three named formats (AWS access key `AKIA…`, JWT, PEM private key) + credential-named assignments (`apiKey`, `secret`, `token`, `password`) + **high-entropy string literals**. Scoped to AST string-literal nodes (not comments). |
| **OWASP patterns** | `security/owasp-patterns.ts` | AST-anchored pattern checks, each tagged with an OWASP Top 10 (2021) category and CWE: SQL injection (CWE-89, two detectors), XSS via `innerHTML` (CWE-79), path traversal (CWE-22), insecure deserialisation (CWE-502), SSRF (CWE-918), hard-coded credential comparison (CWE-798), command injection for Python/Java/Go (CWE-78). |
| **Deprecated & insecure APIs** | `security/api-hazards.ts`, rules in `security/api-hazard-rules.ts` | A **data-driven catalogue of 59 rules** (provisional, pending security-owner review) matched against the Tree-sitter AST: calls, `new` expressions, imports (including `require()`), object/keyword/keyed properties and named nodes. Each rule carries a category (`deprecated`, `insecure-api`, `weak-crypto`, `unsafe-memory`, `insecure-config`), severity, CWE, remediation, the replacement to use, and the version it was deprecated or removed in. |
| **Dependency CVEs** | `security/osv-client.ts` | Detects a manifest (`package.json`, `requirements.txt`, `pom.xml`, `go.mod`, `*.csproj`) by filename or content, queries **OSV.dev** per package/version, buckets findings into critical/high/medium. |
| **ESLint** | `static-analysis/eslint-analyzer.ts` | 12 core rules: `no-undef`, `no-unused-vars`, `no-redeclare`, `no-dupe-keys`, `no-dupe-args`, `no-unreachable`, `no-const-assign`, `no-cond-assign`, `no-debugger`, `no-eval`, `eqeqeq`, `no-var`. Severity 2 → error, 1 → warning. |

**Shannon entropy** (Shannon 1948) of a string $s$ over its distinct characters $x$ with frequency $p(x)$:

$$H(s) = -\sum_x p(x)\,\log_2 p(x)$$

A literal is flagged when its inner text has length ≥ 20 and $H \ge 4.0$ bits/char. The threshold is a practical heuristic (see §14).

The OWASP scanner is **pattern-based, not taint analysis**: it flags syntactic shapes that commonly indicate a
vulnerability; it does not follow data flow across functions or files, so it has both false positives and false negatives.

**API-hazard rules.** The catalogue covers JavaScript/TypeScript (13 rules, applied to `.js/.jsx/.ts/.tsx`), Python (13), Java (8),
Go (8), C and C++ (8 shared, plus 2 C++-only) and C# (7). Examples: `new Buffer()`, `crypto.createCipher` (removed in Node.js 22),
`datetime.utcnow()` and the removed `imp`/`distutils` modules (Python 3.12), `Thread.stop`, `SecurityManager` and the boxed-primitive
constructors (Java), `io/ioutil` and `InsecureSkipVerify: true` (Go), `gets`/`strcpy`/`sprintf` (C), `std::auto_ptr` (C++17), and
`BinaryFormatter`/`Thread.Abort` (.NET). Design points:

- *Precision over recall.* A rule that would fire on common, legitimate code is scoped or omitted. "Weak random" rules
  (`Math.random`, Python `random`, Java `Random`, Go `math/rand`, C `rand`, C# `Random`) report only when the value is bound to a
  secret-looking name (`token`, `password`, `key`, `nonce`, `salt`, `session`, …) or returned from a function with such a name; Go
  `math/rand` rules additionally require the file to import `math/rand` (not `crypto/rand`); `eval`/`exec`/`system` ignore
  constant string arguments; `hashlib.md5(usedforsecurity=False)` is accepted.
- *No double counting.* Patterns the OWASP scanner already reports (`yaml.load`, `subprocess(shell=True)`, `Runtime.exec`,
  `exec.Command`, `innerHTML`) are deliberately not in this catalogue.
- *Findings* have the shape `{ ruleId, category, severity, cweId, file, line, column, snippet, title, message, remediation,
  replacement?, deprecatedSince?, removedIn?, confidence }` and are returned as `security.apiHazards`.
- *Score impact.* Findings add up as `apiHazardPenalty = min(100, Σ w(severity))` with $w$ = critical 25, high 15, medium 8, low 3
  (§6.3). The same scanner runs on the repo-analysis sample, and hazard findings also raise a file's hotspot rank for AI review.
- *Limits.* Matching is syntactic: no type resolution (so `thread.stop()` is recognised by the receiver's name, and an unrelated
  object named like a thread could match), no data-flow, and the version metadata is maintained by hand. Treat findings as review
  prompts; the `confidence` field marks the rules most likely to be noisy (`medium`).

### 5.3 Dynamic analysis

`POST /workspace/dynamic-analysis` runs the code through `docker-sandbox.ts → runSnippet`:

| Language | Command in the container |
|---|---|
| JavaScript | `node snippet.js` |
| TypeScript | `tsx snippet.ts` |
| Python | `python3 snippet.py` |
| Java | `java snippet.java` (single-file source launch) |
| Go | `go run snippet.go` |
| C / C++ | `gcc`/`g++` then run |
| C# | scaffolded console project, `dotnet run` |

Isolation and limits: **no network** (`NetworkMode: none`), memory cap (`SANDBOX_MEMORY_MB`, default 512 MB), 1 vCPU,
128 PIDs, output truncated to 10,000 characters, the container removed afterwards. The command is wrapped in
`timeout <N>s`; exit code **124** (or 137) is reported as `timedOut: true` with the message
*"Execution timed out after 30s and was stopped"*. A hang-guard (timeout + 15 s) kills a container that ignores
`timeout`. If Docker itself is unreachable the API answers **503** *"The code sandbox is unavailable right now…"*.
Unsupported languages return `supported: false` and the list of supported ones.

### 5.4 Repo Analysis pipeline (feature-flagged)

```mermaid
sequenceDiagram
    participant UI
    participant API
    participant SQ as static queue
    participant SW as static worker
    participant DQ as dynamic queue
    participant DW as dynamic worker
    participant AQ as ai queue
    participant AW as ai worker
    participant EV as evaluation.service
    UI->>API: POST /submissions {projectId, sourceUrl}
    API->>API: create Submission + Analysis (QUEUED)
    API->>SQ: enqueue
    SQ->>SW: job (concurrency 5)
    SW->>SW: acquire repo (git clone --depth 1 in sandbox, once)
    SW->>SW: sample files → signals → Metric rows
    SW->>DQ: enqueue
    DQ->>DW: job (concurrency 2)
    DW->>DW: run project tests in sandbox → dynamicAnalysisSuccess
    DW->>AQ: enqueue
    AQ->>AW: job (concurrency 3)
    AW->>AW: hotspot-select 10–15 files → ONE LLM call
    AW->>AW: aiQualityScore, aiAntiPatternCount → Metric rows  then set status ANALYSIS_COMPLETE
    UI->>API: POST /evaluations {analysisId, weightProfileId?}
    API->>EV: Metric rows → component scores → ECQS, MCI, TDRI, PRI
    EV->>API: ECQSScore + Evaluation (status COMPLETED)
```

**Deterministic sampling** (`sampling/repo-sampler.ts`). The sample budget is 40 files (repos ≤ 200 files) or
$\min(60, \max(40, \text{round}(0.05 \times \text{files})))$ above that. Selection is **stratified**: entry points,
round-robin directory coverage, a hotspot pre-pass, then a pseudo-random fill. The PRNG seed is
$\text{SHA-256}(\text{commit} \,\|\, \text{":"} \,\|\, \text{samplingVersion})$ (first 32 bits) feeding **mulberry32**, and
shuffling uses **Fisher–Yates** (Durstenfeld 1964) — never `Math.random` — so the same commit and version always
produce the same sample.

**Hotspot selection** (`sampling/hotspot-scoring.ts`) decides which files the LLM sees. Each metric is min–max
normalised across the sampled files, $\hat x = (x - x_{\min})/(x_{\max} - x_{\min})$ (0 if the range is 0), then:

$$\text{hotspot}(f) = 0.25\,\hat{c} + 0.25\,\hat{s} + 0.15\,\hat{k} + 0.15\,\hat{d} + 0.10\,\hat{\ell} + 0.10\,\hat{a}$$

with $\hat c$ complexity, $\hat s$ security finding count, $\hat k$ coupling, $\hat d$ duplication, $\hat\ell$ function
length, and $\hat a$ architecture (currently the same value as coupling). The top
$\min(15, \max(10, \text{round}(0.3\,n)))$ files go to the AI review, capped at 100 KB total / 8 KB per file.

Other properties: each stage is a separate BullMQ job with 3 attempts and exponential back-off; the AI stage retries
only on HTTP 429/5xx or network errors; the cloned workspace is released when a job exhausts its retries (and by a reaper process);
dynamic analysis scores `dynamicAnalysisSuccess = 100` (tests passed) or `0` (failed) and records nothing when the
project type is unsupported.

---

## 6. The ECQS methodology

### 6.1 Definition

The **Enterprise Code Quality Score** is a weighted sum of six component scores, each on a 0–100 "higher is better" scale:

$$\boxed{\;\text{ECQS} = w_{MS}\,MS + w_{AIS}\,AIS + w_{SS}\,SS + w_{TS}\,TS + w_{DS}\,DS + w_{PS}\,PS\;}$$

| Symbol | Component | What it measures |
|---|---|---|
| $MS$ | Maintainability | Lint hygiene, duplication, function size, coupling, (repo) AI quality |
| $AIS$ | Architectural Integrity | Cycles, god classes, AI-detected anti-patterns (penalty model) |
| $SS$ | Security | Secrets, OWASP patterns, dependency CVEs |
| $TS$ | Testing | Test-to-code ratio, test-run outcome |
| $DS$ | Documentation | Doc-comment coverage |
| $PS$ | Performance | Cyclomatic-complexity proxy |

Weights come from the user's [weighting profile](#7-weighting-profiles). The default ("Balanced Default",
the specification's official weights) is:

$$w = (0.25,\;0.20,\;0.20,\;0.15,\;0.10,\;0.10)$$

If $\sum w_i = 1$ and every component is in $[0,100]$ then ECQS $\in [0,100]$. The server enforces
$|\sum w_i - 1| < 0.01$ and each $w_i \in [0,1]$.

This is a **weighted sum model** (WSM), the simplest multi-criteria aggregation: transparent, linear, and each
component's marginal effect is exactly its weight ($\partial\,\text{ECQS}/\partial\,C_i = w_i$). Its known
limitation is full compensation: a very high score on one component can offset a very low one (§14).

### 6.2 Interpretation bands

| ECQS | Label |
|---|---|
| ≥ 85 | Excellent |
| ≥ 70 | Good |
| ≥ 50 | Fair |
| < 50 | Needs Attention |

The same bands label each component and each normalised signal. They are presentation thresholds chosen by the
project; they are not derived from a benchmark corpus.

### 6.3 From raw signals to component scores

**Step 1 — normalise** each raw metric $v$ to a 0–100 "higher is better" score $\sigma(v)$ with
$\text{clamp}(x) = \min(100, \max(0, x))$ (`modules/scoring/signal-category-map.ts`):

| Component | Metric (raw unit) | $\sigma(v)$ | Reaches 0 at |
|---|---|---|---|
| MS | `eslintErrorDensity` (errors / 100 LOC) | $\text{clamp}(100 - 20v)$ | 5 / 100 LOC |
| MS | `eslintWarningDensity` (warnings / 100 LOC) | $\text{clamp}(100 - 10v)$ | 10 / 100 LOC |
| MS | `duplicationPercent` (%) | $\text{clamp}(100 - 10v)$ | 10 % |
| MS | `avgFunctionLength` (lines) | $\text{clamp}(100 - 2\max(0, v-25))$ | 75 lines |
| MS | `avgAfferentCoupling` | $\text{clamp}(100 - 10\max(0, v-8))$ | 18 |
| MS | `avgEfferentCoupling` | $\text{clamp}(100 - 10\max(0, v-8))$ | 18 |
| MS | `aiQualityScore` (0–100, repo only) | $\text{clamp}(v)$ | — |
| SS | `secretsFound` (count) | $0$ if $v>0$ else $100$ | any |
| SS | `owaspFindingsCount` | $\text{clamp}(100 - 20v)$ | 5 findings |
| SS | `apiHazardPenalty` (severity points, 0–100) | $\text{clamp}(100 - v)$ | 100 points |
| SS | `dependencyVulnCriticalCount` | $\text{clamp}(100 - 50v)$ | 2 |
| SS | `dependencyVulnHighCount` | $\text{clamp}(100 - 20v)$ | 5 |
| SS | `dependencyVulnMediumCount` | $\text{clamp}(100 - 5v)$ | 20 |
| TS | `testToCodeRatio` (test LOC ÷ prod LOC) | $\text{clamp}(100\,v/0.5)$ | ratio 0 (full marks at ≥ 0.5) |
| TS | `dynamicAnalysisSuccess` (0 or 100) | $\text{clamp}(v)$ | — |
| DS | `docCoveragePercent` (%) | $\text{clamp}(v)$ | — |
| PS | `avgCyclomaticComplexity` | $\text{clamp}(100 - 6.67\max(0, v-10))$ | 25 |

The "grace" terms (25 lines, $C_a/C_e = 8$, $CC = 10$) encode the specification's "enterprise benchmark"
thresholds; below them a signal scores 100.

`apiHazardPenalty` is already a 0–100 penalty (§5.2.7): $v = \min\!\big(100,\ 25\,n_{crit} + 15\,n_{high} + 8\,n_{med} + 3\,n_{low}\big)$.
Like every signal it enters the Security *average*, so its effect is diluted by the other Security signals: one high-severity API
finding lowers $\sigma$ to 85 and the Security score by 2.5 points when six signals are averaged, whereas a hard-coded secret
(σ = 0) lowers it by about 17. The penalty therefore ranks risky code below clean code without dominating the component.

**Step 2 — aggregate** each component except AIS as the **arithmetic mean of its available normalised signals**:

$$C = \frac{1}{|S_C|}\sum_{m \in S_C} \sigma_m(v_m), \qquad C = 70 \text{ if } S_C = \varnothing$$

The value **70** is a neutral default used when a component has no applicable signal (for example $TS$ for a
pasted snippet, which has no tests). Because it is a constant, such a component contributes
$70\,w_C$ to every score and never differentiates two snippets.

**Step 3 — Architectural Integrity** is penalty-based, not averaged:

$$AIS = \text{clamp}\big(100 - 10\,\text{CircularDeps} - 15\,\text{GodClasses} - 8\,\text{AIAntiPatterns}\big)$$

The specification also subtracts $5 \times \text{LayerViolations}$; detecting layer violations needs a declared layer
map the app does not collect, so that term is **always 0** (documented in the code).

**Step 4 — combine** with the weighted sum of §6.1.

#### Which signals exist in which flow

| Component | Workspace snippet | Repo Analysis |
|---|---|---|
| MS | ESLint error/warning density, duplication, function length | + afferent/efferent coupling, `aiQualityScore` |
| AIS | **always 100** — the cycle/god-class counts are computed but not passed into the score metrics | cycles, god classes, `aiAntiPatternCount` |
| SS | secrets, OWASP findings, deprecated/insecure APIs, dependency CVEs | same |
| TS | **70** (no tests in a snippet) | `testToCodeRatio`, `dynamicAnalysisSuccess` |
| DS | doc coverage | same |
| PS | average cyclomatic complexity | same |

So in the Workspace, **only MS, SS, DS and PS can differ between two snippets** under a given profile; AIS and TS
are constants (100 and 70). This is a real limitation of the current implementation (§14).

### 6.4 Companion indices

Computed for repo analyses (`scoring.service.ts`) and stored on `ECQSScore`:

**Maintainability Confidence Index (MCI)**

$$MCI = 100\,\big(0.4\,MI_n + 0.3\,(1 - D) + 0.3\,L\big)$$

with $MI_n = \text{clamp}(MI)/100$, $D = \text{clamp}(\text{duplicationPercent})/100$,
$L = \text{clamp}(100 - 5\,C_e)/100$, and the **approximate** Maintainability Index

$$MI \approx 171 - 0.23\,\overline{CC} - 16.2\,\ln(\max(\overline{\text{LOC}_{fn}}, 1))$$

The original index (Oman & Hagemeister 1992; Coleman et al. 1994) is
$MI = 171 - 5.2\ln(\text{HV}) - 0.23\,CC - 16.2\ln(\text{LOC})$; the implementation drops the Halstead Volume
term because no operator/operand counter exists, and uses mean function length as the size term. $L$ replaces
LCOM4 with an efferent-coupling proxy.

**Technical Debt Risk Index (TDRI)** — engineering-hours:

$$TDRI = 2\,N_{CC>15} + 0.5\,\text{duplicationPercent} + 1.5\,(N_{OWASP} + N_{secrets} + N_{cycles} + N_{godClasses})$$

The hour constants are **illustrative SQALE-style estimates, not calibrated** against historical cost data (see the code comment).

**Production Readiness Index (PRI)**

$$PRI = 0.35\,SS + 0.30\,TS + 0.20\,\text{ErrorHandlingCoverage} + 0.15\,\text{LoggingCoverage}$$

Missing coverage defaults to 100.

### 6.5 Worked example

Metrics for a mid-quality repository (values chosen for illustration; results produced by running the actual
`scoring.service.ts` functions):

| Metric | Raw | $\sigma$ |
|---|---|---|
| eslintErrorDensity | 0.5 | 90.00 |
| eslintWarningDensity | 2 | 80.00 |
| duplicationPercent | 6 | 40.00 |
| avgFunctionLength | 40 | 70.00 |
| avgEfferentCoupling | 10 | 80.00 |
| avgAfferentCoupling | 4 | 100.00 |
| **MS** = mean(90, 80, 40, 70, 80, 100) | | **76.67** |
| secretsFound / owasp / crit / high / medium / apiHazardPenalty | 0 / 1 / 0 / 1 / 2 / 0 | 100, 80, 100, 80, 90, 100 → **SS = 91.67** |
| testToCodeRatio / dynamicAnalysisSuccess | 0.3 / 100 | 60, 100 → **TS = 80.00** |
| docCoveragePercent | 50 | **DS = 50.00** |
| avgCyclomaticComplexity | 14 | $100 - 6.67 \times 4 =$ **PS = 73.32** |
| circular = 1, god = 0, AI anti-patterns = 1 | | $AIS = 100 - 10 - 0 - 8 =$ **82.00** |

With the **Balanced Default** profile:

$$\text{ECQS} = 0.25(76.67) + 0.20(82) + 0.20(91.67) + 0.15(80) + 0.10(50) + 0.10(73.32) = \mathbf{78.23}\ (\text{Good})$$

With **Security-Critical** $(0.20, 0.25, 0.35, 0.10, 0.05, 0.05)$ the same evidence gives **82.08**. Companion indices:
$MCI = 83.2$, $TDRI = 12$ h, $PRI = 74.1$.

*Assumption:* the example repository has no deprecated or insecure API usage, so `apiHazardPenalty` is 0 and its σ is 100. That
sixth, perfect signal raises SS from 90.00 (the `1.0.0` figure) to 91.67 purely through averaging; with real findings it would pull SS down instead.

### 6.6 Properties

- **Bounded and monotone** — every $\sigma$ is clamped to [0,100] and non-increasing in "badness", so the score never
  improves when a defect count rises.
- **Saturating** — below the grace thresholds a signal scores 100, so cosmetic differences (e.g. CC 3 vs CC 9) do not
  change the score. Two snippets of CC 1 and CC 10 get the same PS.
- **Explainable** — `breakdown` returns each component's value, weight and contribution (`weight × value`), plus every
  raw metric with its own normalised interpretation; the UI shows the methodology table beside the score.
- **Reproducible** — deterministic extractors and a seeded sampler, plus version stamps (§2.7). The LLM-derived inputs
  (`aiQualityScore`, `aiAntiPatternCount`) are **not** reproducible run to run.

### 6.7 Academic grounding of each element

| Element | Basis | What the source supports | Caveat |
|---|---|---|---|
| Cyclomatic complexity ($1 + \text{decisions}$) | McCabe 1976; Watson & McCabe 1996 | Definition of $v(G)$; a limit of **10** per module is McCabe's recommendation | Landman et al. 2016 find CC only *moderately* correlated with SLOC and not redundant — but also that it adds limited information once size is controlled |
| Threshold-and-risk-band design (grace thresholds, per-metric scoring) | Heitlager et al. 2007; Alves et al. 2010; Baggen et al. 2012 | Maintainability can be rated by mapping each metric onto banded scores, with thresholds from benchmark data | ECQS thresholds come from the project's specification, **not** from a benchmark derivation as in Alves et al. |
| Function size | Heitlager et al. 2007 (unit size) | Unit size is a recognised maintainability driver | The 25-line grace and 2 pts/line slope are heuristics |
| Maintainability Index | Oman & Hagemeister 1992; Coleman et al. 1994 | The polynomial/logarithmic form and its constants | Used here **without** Halstead Volume and only in MCI; the index itself is contested as a single number (Heitlager et al. 2007) |
| Code duplication | Juergens et al. 2009; Kamiya et al. 2002; Broder 1997; Roy & Cordy 2007 | Clones, especially inconsistently changed ones, cause faults; token-based detection and $k$-shingling are established techniques | Exact-match shingles only (Type-1/2); thresholds (0 at 10 %) are heuristic |
| Coupling ($C_a$, $C_e$) | Stevens, Myers & Constantine 1974; Chidamber & Kemerer 1994; Briand et al. 1999; Martin 2003 | Coupling harms changeability/testability; $I = C_e/(C_a + C_e)$ is Martin's instability | The threshold 8 is the specification's; only JS/TS/Python imports resolve |
| Circular dependencies | Tarjan 1972; Martin 2003 (acyclic-dependencies principle); Oyetoyan et al. 2013 | SCC detection is linear-time; cyclic components are associated with higher defect-proneness | Penalty weight 10 per cycle is a design choice |
| God Class | Riel 1996; Marinescu 2004; Lanza & Marinescu 2006; Fowler 2018 ("Large Class") | Detection by combining size and complexity metrics | Marinescu reports modest accuracy for such detection strategies; WMC is not used here |
| AIS penalty magnitudes (5/10/15/8) | Spec cites Fowler 2018 | Qualitative relative remediation effort | Magnitudes are **not empirically derived** |
| Documentation | de Souza et al. 2005 | Source-level documentation is among the artefacts maintainers actually use | Coverage ≠ quality; counts all functions, not only public API |
| Secrets / entropy | Shannon 1948; Meli et al. 2019 | Entropy measures randomness; secret leakage in repositories is widespread and detectable by pattern + entropy | The 4.0 bits / 20 chars threshold is heuristic and will mis-flag some strings |
| OWASP / CWE tagging | OWASP Top 10 (2021); MITRE CWE | A recognised taxonomy for classifying findings | Pattern matching ≠ taint analysis (Chess & McGraw 2004 discuss this trade-off) |
| Test-to-code ratio | Zaidman et al. 2011; Mockus et al. 2009 | Test/production co-evolution and coverage relate to quality | **Mixed evidence:** Inozemtseva & Holmes 2014 find coverage only weakly correlated with test-suite effectiveness. The spec's "Nagappan et al., 2006" attribution could not be verified here |
| Logging / error handling (PRI) | Yuan et al. 2012 | Logging is pervasive and consequential in practice | Presence per file is a crude proxy |
| Weighted-sum aggregation | Keeney & Raiffa 1976; Triantaphyllou 2000; Saaty 1990 | WSM/MCDA theory; AHP for deriving weights from pairwise judgements | ECQS weights were set by judgement, not elicited with AHP |
| Quality-model structure (factors → measures → score) | ISO/IEC 25010; Wagner et al. 2015 (Quamoco) | Hierarchical quality models with weighted aggregation | ECQS is a much smaller model than Quamoco |
| Technical debt in hours (TDRI) | Cunningham 1992; Letouzey 2012 (SQALE) | Debt metaphor; remediation-cost model | Unit costs are illustrative |
| Maintainability decay over time | Lehman 1980 | Software tends to degrade unless actively maintained | Qualitative support only |

### 6.8 Mathematical notes on the choices

- **Why linear penalties?** Each $\sigma$ is piecewise-linear, which keeps scores explainable ("each ESLint error per 100
  lines costs 20 points") at the cost of ignoring diminishing or accelerating effects that empirical studies sometimes find.
- **Why a mean inside a component?** The arithmetic mean is the unweighted WSM; it treats all signals in a component as
  equally important. Unequal importance would need within-component weights (not implemented).
- **Why 70 as the default?** It sits at the "Good" boundary — neutral, neither rewarding nor punishing absent evidence —
  but it is an arbitrary constant; a missing-data model (excluding the component and re-normalising weights) is an alternative.

### 6.9 Specification vs implementation

| Specification item | Status in code |
|---|---|
| ECQS weighted sum; AIS penalty formula; MCI, TDRI, PRI | **Implemented** (with the documented approximations above) |
| Cyclomatic complexity as $E - N + 2P$ | Implemented as $1 + \text{decision points}$ (equivalent for structured functions) |
| Cognitive complexity, nesting depth, parameter count, WMC, LCOM4, Halstead Volume | **Not implemented** |
| Duplication Type-3 clones, LOC-based percentage | **Not implemented** — token $k$-gram proxy instead |
| Layer violations (AIS) | **Always 0** — no layer map |
| God class = LOC > 500 ∧ methods > 20 ∧ WMC > 120 | WMC condition omitted |
| OWASP: all ten categories with taint analysis | A subset of patterns across A01, A03, A07, A08, A10 — no taint analysis |
| Test density, test reliability anti-patterns | **Not implemented** (only test-to-code ratio and test-run result) |
| API documentation coverage on public symbols; comment density; ADR references | Coverage counts all declarations; the others are **not implemented** |
| Performance score from N+1 detection | **Not implemented** — complexity proxy only |
| Deprecated/obsolete API detection (not in spec §9.4) | **Added beyond the spec** (`METRIC_VERSION` 1.1.0): a provisional 59-rule catalogue, syntactic matching only (§5.2.7) |
| Benchmark knowledge repository and Benchmark Deviation Score (BDS) | **Not implemented** in this codebase |
| Weight profiles "versioned" | Not versioned; the weights actually used are snapshotted in `Evaluation.weights` |
| Hallucination mitigation for the AI layer (spec §7) | Partial: structured output (Zod), "quote verbatim" instructions, and a text-match check before a fix is applied (§8.3); no confidence gating or second-pass verification |

---

## 7. Weighting profiles

### 7.1 What a profile is

A profile is a named vector $(w_{MS}, w_{AIS}, w_{SS}, w_{TS}, w_{DS}, w_{PS})$ with each $w \in [0,1]$ and
$\sum w = 1$ (server tolerance 0.01). The UI works in whole percentages and requires each value in 0–100 and the total
to equal 100 % (± 0.5) before **Save** is enabled; the API independently enforces the same rules.

### 7.2 Seeded profiles, ownership and the default

Every user receives their own copy of five profiles the first time they use the feature (`ensureSeeded`):

| Profile | MS | AIS | SS | TS | DS | PS | Intended for |
|---|---|---|---|---|---|---|---|
| **Balanced Default** *(initial default)* | 25 | 20 | 20 | 15 | 10 | 10 | The specification's official weights |
| **Security-Critical** | 20 | 25 | 35 | 10 | 5 | 5 | Fintech, healthcare, government |
| **Legacy Modernisation** | 35 | 30 | 10 | 20 | 5 | 0 | Teams reducing technical debt |
| **Startup Velocity** | 20 | 15 | 25 | 30 | 5 | 5 | Early-stage products, rapid iteration |
| **Research Default** | 25 | 20 | 20 | 15 | 10 | 10 | Benchmarking studies |

Rules:

- **Per-user.** Profiles are scoped to their owner. Another user's profile id returns 404 for read, update, delete,
  set-default and use in an analysis. (Before migration `20261018120000` profiles were shared by all users; existing rows
  were assigned to the oldest account.)
- **Exactly one default per user.** `PUT /weight-profiles/:id/default` clears the flag on the user's other profiles in
  one transaction. The default profile cannot be deleted (409).
- **Edit / create / delete** — name ≤ 100 characters, description ≤ 500; deletion needs confirmation in the UI.

### 7.3 Resolution order

```mermaid
flowchart TD
    A[Run requests scoring] --> B{weightProfileId given?}
    B -- yes --> C[Load profile for this user]
    C --> D{Found?}
    D -- no --> E[404 'Weight profile not found']
    D -- yes --> G[Use its weights]
    B -- no --> F[User's default profile]
    F --> G
    G --> H[ECQS = Σ wᵢ · Cᵢ]
    F -. lookup fails .-> I[Fallback: Balanced weights 0.25 / 0.20 / 0.20 / 0.15 / 0.10 / 0.10]
    I --> H
```

In the Workspace the selector offers *Default (<name>)* plus the user's other profiles. If the stored selection no
longer exists (deleted), the workspace silently falls back to the default. Changing the selector **re-scores any static
results already on screen**; a finished comparison is *not* re-run (it needs a new LLM call) and keeps its original profile
until **Compare** is run again.

### 7.4 Why re-weighting is cheap

Component scores $C_i$ are independent of the weights. For repo analyses the `Metric` rows are stored, so
`POST /evaluations` with a different `weightProfileId` only recomputes $\sum w_i C_i$. The `Evaluation` row stores the
weights used so old scores stay explainable.

### 7.5 Sensitivity and choosing weights

Because $\partial\,\text{ECQS}/\partial\,C_i = w_i$, a profile change shifts a score by $\sum (w_i' - w_i)\,C_i$. In the worked
example (§6.5) moving from Balanced to Security-Critical changes ECQS from 77.90 to 81.50 because security (90) and
architecture (82) are that repository's strongest components. **Rankings can reverse between profiles**, so compare
scores only under the same profile (the Comparison feature enforces this — §9).

Guidance for new profiles: derive weights from stakeholder pairwise comparisons (AHP, Saaty 1990) rather than
intuition, keep the vector normalised, and record the rationale in the profile description. Setting a weight to 0
removes a component from the score entirely (as Legacy Modernisation does for PS).

---

## 8. Refactor feature

### 8.1 Workspace refactor

`POST /workspace/refactor` `{ code, language, filename }` → `generateSnippetRefactor` → `refactorSnippet`:

1. The code is **truncated to 6,000 characters** (`MAX_AI_SNIPPET_CHARS`) to fit the LLM provider's per-minute token budget.
2. One structured-output call (Zod schema) asks for **every distinct issue in one pass**, up to **10**, most severe first.
   Each suggestion is `{ issue, severity (LOW|MEDIUM|HIGH), explanation, before, after }` where `before` must be quoted
   **verbatim** from the snippet.
3. An empty list is valid and means "no real issues".
4. The result is saved as a `refactor` run and returned (HTTP 201) with `runId`.

`filename` is required (a missing one returns 400). The UI shows suggestions as paged cards with a before/after view,
a severity badge, per-block Copy, an expanded split view and PDF export.

### 8.2 Applying a suggestion — conflict markers

"Resolve in Editor" inserts the suggestion into the editor as a merge conflict (`utils/merge-markers.ts`):

```
<<<<<<< ORIGINAL
…the user's real code…
=======
…the AI's replacement…
>>>>>>> AI REFACTOR
```

- The `before` snippet is located in the source with an **exact match first**, then a **whitespace-tolerant line-by-line
  match** (leading/trailing whitespace ignored) because LLMs often return dedented code. The block's ORIGINAL side
  always shows the user's actual lines, never the AI's reformatted copy.
- If the snippet cannot be found the user sees *"Could not locate the exact snippet… it may have changed since this
  refactor was generated"* and the code is **not** modified.
- **Accept Refactor** / **Keep Original** resolve the block; each mutation pushes the previous text onto an undo stack
  (per side) with Undo/Redo buttons. Dismissing a card never touches the code.
- CodeMirror decorates `<<<<<<<`, `=======`, `>>>>>>>` lines and the two halves distinctly.

### 8.3 Safeguards and limits

| Risk | Mitigation |
|---|---|
| LLM invents code not in the file | Verbatim-quote instruction + the editor refuses to apply a block whose `before` cannot be found |
| Silent destructive edit | Changes appear as a reviewable conflict; undo available |
| Oversize input | 6,000-character truncation (so suggestions refer only to that part) |
| Provider outage / rate limit | Error toast and error terminal; no partial change |
| Output validity | Zod schema; suggestion count capped at 10 |

### 8.4 Repo-level refactor

For repo analyses the AI worker's concerns can be turned into fixes: `suggestRefactorsForConcerns` sends the hotspot
sample plus the full concern list in **one** call and asks for one `{file, concern, explanation, before, after}` per
concern, omitting concerns that cannot be tied to code. (Spec §7 names a `REFACTOR_PLAN` prompt type; the code implements
it as these two functions.)

### 8.5 Academic context

Refactoring is "changing internal structure without changing observable behaviour" (Opdyke 1992; Fowler 2018).
Mens & Tourwé 2004 survey the activities involved (identify, propose, apply, assess). ECQS covers the first two with an
LLM and leaves *behaviour preservation* to the user's review — **the platform does not run tests against a suggested
change**, so a suggestion is a proposal, not a verified refactoring. LLM output can be fluent and wrong
(hallucination; Ji et al. 2023), which is why application is human-gated.

---

## 9. Comparison feature

### 9.1 Design

`POST /workspace/compare` takes `sourceA`, `sourceB` (each `code`, `language`, `filename`) and an optional
`weightProfileId`. Three computations run in parallel (`compareSources`):

1. `compareSnippets` — **LLM** pairwise judgement → `{ winner: A|B|tie, summary, differences[] }`.
2. `analyzeStatic(A, weights)` and 3. `analyzeStatic(B, weights)` — the **deterministic ECQS** report for each side.

The response combines them: the LLM verdict, `refactorQuality: { A, B }` (the two ECQS reports, used for the
per-component table and radar), and links (`staticRunId`) to the two full static runs that were also saved. Three
history rows are written: two `static` runs and one `compare` run.

```mermaid
flowchart LR
    A[Source A] --> LLM
    B[Source B] --> LLM
    A --> SA[Static analysis A] --> R[Response]
    B --> SB[Static analysis B] --> R
    LLM[LLM comparison<br/>winner · summary · differences] --> R
    W[Weight profile] --> SA
    W --> SB
    R --> UI[Winner badge · radar overlay · per-component table · links to full reports]
```

### 9.2 Properties

- **Same profile on both sides** — one `weightProfileId` is applied to both, so the two scores are directly comparable.
- **Each side keeps its own language**; mixed languages are allowed (e.g. Python vs JavaScript).
- **Identical sources** yield identical ECQS scores and the LLM normally answers *tie* (verified in testing).
- Both sources must be non-empty and within the size limit; the Compare button says why it is disabled otherwise.

### 9.3 Interpreting the result

Two different instruments are shown together and **can disagree**:

| Instrument | Nature | Reproducible |
|---|---|---|
| ECQS per side and per component | Deterministic, signal-based | Yes |
| *Winner*, summary, differences | LLM judgement of readability, maintainability, structure, safety | No |

For example, the LLM may favour the better-formatted file while the signals score both 100 — treat the **ECQS
delta** as the quantitative comparison and the LLM text as qualitative commentary.

### 9.4 Known limits (and why)

- **Position bias.** LLM judges can prefer a particular answer position and are not always consistent when the two
  candidates are swapped (Zheng et al. 2023 measured this for several models). The platform sends A then B once and does
  **not** run a swapped second pass, so a close call may depend on order. A mitigation (evaluate both orders and report
  *tie* on disagreement) is listed in §14.4.
- **Truncation.** Each source is cut to 6,000 characters for the LLM only; the ECQS scores use the full code.
- **Radar overlay** (`CompareRadarChart.vue`) plots the six component scores of A and B with a legend; it is in the
  results drawer and on the saved-run page.
- **Reload.** Opening a saved comparison from History restores both sources, their languages (pinned), and the result
  in Paste mode.

---

## 10. History and dashboard analytics

### 10.1 Run lifecycle

```mermaid
stateDiagram-v2
    [*] --> Live: analysis saved
    Live --> Deleted: DELETE /workspace-history/:id (soft)
    Deleted --> Live: POST /:id/restore (Undo toast or Recently deleted)
    Deleted --> [*]: DELETE /:id/permanent (confirmed)
```

- Paged list (used by the History page and the dashboard table): `GET /workspace-history/page?kind=&deleted=&page=&pageSize=`
  returns `{ items, total, page, pageSize, totalPages }`. `pageSize` is one of 10, 25 (default), 50, 100; the page and
  the total are read in one transaction so they agree. The UI shows numbered pages, a rows-per-page selector and
  "Showing 26–50 of 137 runs", keeps `page`, `size`, `kind` and `deleted` in the URL, sends a stale `?page=99` to the
  last real page, and steps back a page when the last row of a page is deleted. The filter shows per-type counts.
- Plain list (kept for compatibility): `GET /workspace-history?kind=&deleted=&limit=&offset=` — an array, newest first, ≤ 100.
- Only ids, kinds, filenames and dates are read for lists; the full `sourceA`/`result` JSON is fetched on demand
  (`GET /workspace-history/:id`).
- `GET /workspace-history/analytics` is registered **before** `/:id` so "analytics" is not treated as a run id.
- Every route filters by the caller's `userId`; other users' runs are 404.

### 10.2 Dashboard analytics

Computed from the user's live `static` runs (`getWorkspaceAnalytics`, latest 2,000 rows):

$$\text{avgScore} = \frac{1}{n}\sum_{i=1}^{n} s_i,\quad \text{best} = \max s_i,\quad \text{latest} = s_n,\quad \text{previous} = s_{n-1}$$

where $s_i$ is `result.ecqs.score` of the $i$-th scored run in chronological order. The response also carries
`bestRunId`, `latestRunId` and `previousRunId` (the runs behind those scores; ties for best go to the most recent run),
which the dashboard uses for the "View result" and "Open source" links on the Best and Latest cards. The trend chart plots the last
$N$ scored runs; "runs in the last 14 days" and "runs by type" count live runs. Deleted runs are excluded. The
dashboard refreshes every 30 s while visible, on tab focus, and on demand, and shows a retry banner if the first
load fails.

---

## 11. Frontend architecture

### 11.1 Structure

```
frontend/app
├── pages/            dashboard, login, register, docs (this documentation), workspace/compare,
│                     workspace/history[/id], settings/weight-profiles, projects, submissions/new,
│                     analyses/[id]/*, admin/*
├── layouts/app.vue   top bar, off-canvas sidebar (below md), toaster
├── components/       CodeEditorPanel, CapabilityRadarChart, CompareRadarChart, StaticAnalysisReport,
│                     RefactorSlider, FileDropZone, ZipPickerModal, AppSelect/Modal/Toaster,
│                     ConfirmDialog, ErrorTerminal, PageLoading, PageNotFound
├── composables/      useApi, useToast, useSourceUpload, usePdfExport, useClipboardCopy, useTheme …
├── stores/           auth (cookie session), workspace (sessionStorage), feature-flags
├── middleware/       auth (protect), guest (redirect signed-in users), repo-analysis-enabled
└── utils/            api-error, validation, detect-language, merge-markers, docs-markdown, editor/*
```

### 11.1a The `/docs` page

This document is published inside the platform at **`/docs`** (signed-in users). It is authored once, as
`docs/TECHNICAL_DOCUMENTATION.md`, and rendered by `utils/docs-markdown.ts` (markdown-it for structure, KaTeX for formulas)
into the page `pages/docs/index.vue`. Features: a sticky "On this page" index that follows scrolling, full-text search
(press `/`), shareable heading links, Mermaid diagrams drawn on demand and re-drawn when the theme changes (click a diagram to
enlarge it), print-friendly styles and a phone layout. Raw HTML in the source is disabled and search snippets are escaped.
Editing the Markdown file updates the page; no other change is needed.

### 11.2 Authentication and routing

- The session (`{user, token}`) is stored in the `ecqs.auth` **cookie** (1 h, `SameSite=Lax`) so SSR middleware can redirect
  unauthenticated requests to `/login?redirect=<path>` before rendering protected HTML.
- `redirect` is validated (`safeRedirect`): only in-app paths are followed (no `//host` or absolute URLs).
- A 401 from any API call clears the session and returns to login with a *session expired* notice (`useApi.handleUnauthorized`).
- `guest` middleware sends an already-signed-in user away from `/login` and `/register`.

### 11.3 Loading, empty and error states

| Situation | Behaviour |
|---|---|
| Action running | Spinner icon, disabled button, `aria-busy`, status banner ("Analysing…", "Comparing both sources — up to a minute…") |
| Result ready | Success toast and scroll to the result |
| Initial page load | Skeleton placeholders (`PageLoading`, history, profiles, run detail) |
| Empty data | Explicit empty-state text; the dashboard shows zeros/"—" (never `NaN`) |
| Not found | `PageNotFound` panel with a way back |
| Failure | Toast + error terminal with a readable message; Retry where the action is idempotent |
| Disabled action | `title` and visible hint stating why |
| Stale result | Cleared as soon as the code changes (§4.3); History keeps the saved run |
| List size | Every table listing shows a count ("31 runs", "Showing 10 of 31 runs", "12 findings · 3 errors · 9 warnings") |

### 11.4 Error-message pipeline

`utils/api-error.ts → friendlyApiMessage(err)`:

1. No response and a network-like error → *"Can't reach the server. Check your connection and try again."*
2. The API's own `error` sentence if present (the backend now sends human sentences).
3. Legacy field-level Zod messages as a fallback.
4. A per-status default (401 session expired, 403 permission, 404 not found, 413 too large, 429 slow down, 5xx server problem).

Sign-in deliberately collapses 400/401 into *"Invalid email or password."* so the form never reveals which field was wrong.

### 11.5 Responsive behaviour

The platform supports phones, tablets and desktops. The breakpoint that separates "drawer layout" from "desktop
layout" is **`lg` (1024 px)**: below it the sidebar is an off-canvas drawer opened from a header button (with a
backdrop; it closes on navigation), the editors stack vertically, the workspace action bar is an in-flow section, and the
results drawer is a full-width panel. From `lg` upward the layout is the fixed-sidebar desktop design with editors side
by side and the action bar pinned to the bottom. Supporting rules:

- **No horizontal page scroll** from 360 px up; wide content (tables, code, diagrams, formulas) scrolls inside its own
  container.
- **Tables become cards on phones** (history, weight profiles); on tablets they keep their columns and scroll if needed.
  Row actions are always visible on touch screens (hover-only actions appear only at `lg` and above).
- **Touch:** the results drawer's resize handle uses pointer events (mouse, touch and pen); buttons in card layouts are at
  least 40 px high.
- **Viewport height** uses `dvh`, so the layout follows mobile browser chrome and the on-screen keyboard.
- Toasts sit near the bottom edge below `lg` and above the pinned action bar at `lg` and up.

---

## 12. Security design

| Concern | Control | Where |
|---|---|---|
| Passwords | bcrypt, 10 rounds; policy ≥ 8 chars with upper, lower and special character; full-name letters only | `auth.service.ts`, `auth.types.ts` |
| Sessions | HS256 JWT, 1 h expiry, `JWT_SECRET` required; bearer on every request | `auth.middleware.ts` |
| Account enumeration | Identical error for unknown email and wrong password | `auth.service.ts` |
| Email handling | Lower-cased and trimmed; case-insensitive lookup; duplicate → 409 (race-safe via unique index) | `auth.*` |
| Authorisation | Per-user scoping on runs, profiles, projects/analyses/reports; 404 for foreign ids | all routers |
| SSRF (URL fetch) | `http(s)` only; DNS-resolved addresses checked against loopback, RFC 1918, link-local/metadata, unique-local IPv6; 10 s timeout; 300,000-character cap; redirects followed **manually** (≤ 5 hops) with scheme and address re-checked on every hop | `net/safe-fetch.ts` |
| Upload abuse | 200 KB / 10 MB limits, text-only check, ZIP listing without decompression, ≤ 1,000 entries, path normalisation, 20 uploads/min/user, S3 prefix per user | `workspace/upload/*` |
| Code execution | Network-less container, memory/CPU/PID limits, timeout + hang guard, output cap, container removed | `docker-sandbox.ts` |
| Input size | 200,000 chars per source; 1 MB JSON body | `workspace.types.ts`, `app.ts` |
| Transport headers | `helmet` defaults; CORS enabled (tighten `cors()` origins for production) | `app.ts` |
| Error disclosure | Generic 500 message; stack traces only in server logs | `app.ts` |
| Secrets in repo | `.env` not committed; `.env.example` documents variables | |

Residual risks to address before production: the SSRF check resolves DNS separately from the connection, so a DNS-rebinding attacker could still return a public address to the check and a private one to the request — pin the resolved IP when connecting; restrict CORS origins; add rate limits to auth and analysis endpoints; move the
JWT to an `HttpOnly` cookie or add refresh/revocation; add a lifecycle rule to expire `workspace-uploads/` in S3 (the app
never deletes uploads); consider SAST-style review of the sandbox image and egress policy for the repo-analysis clone step.

---

## 13. Testing and quality assurance

### 13.1 Automated

- **Backend (Vitest + Supertest):** 44 files / 336 tests at the time of writing — route behaviour with mocked services,
  scoring maths, signal extractors, sampling determinism, SSRF/safe-fetch, upload limits and rate limit, auth, history analytics,
  and the new HTTP-error helpers. Run `npm test --workspace=backend`.
- **Type-check/lint:** `tsc --noEmit` (backend), ESLint (frontend), `vue-tsc` (frontend). One pre-existing `nuxt.config.ts` typing error remains.
- The frontend has no unit-test runner; its behaviour is covered by the manual register below.

### 13.2 Manual register and in-browser pass

`ECQS_Test_Cases.docx` (21 sections, ≈ 240 cases) was executed in a real browser plus direct API calls. Defects found and
fixed during that pass are recorded in the project's change history and include per-user weight profiles, authentication
gaps, SSRF redirect re-validation, case-insensitive emails, sandbox timeout reporting, language-detection errors, history paging, 200,000-character
handling, responsive layout and error-message quality. Cases deliberately not executed: the repo-analysis result pages
(feature flag off).

### 13.3 Suggested additions

Add a frontend unit-test runner (Vitest) for `detect-language`, `merge-markers`, `validation` and `api-error`; add a
property-based test asserting ECQS ∈ [0,100] and monotonicity for random metric vectors; add contract tests for
`signal-category-map` thresholds so changing one forces a `METRIC_VERSION` bump.

---

## 14. Validity, limitations and future work

### 14.1 What the score is — and is not

ECQS is a **transparent, heuristic composite of static proxies**. It is useful for *relative* comparison, trend tracking and
explaining which signals pull a score down. It is **not** a validated predictor of defects, effort or business value:

- No study in this repository relates ECQS to external criteria (defect density, change effort, incident rate).
- Thresholds and weights are specification-level judgements; the cited work shows that metric thresholds *can* be derived
  from benchmark data (Alves et al. 2010), but ECQS has not done so.
- Static proxies miss runtime behaviour: `PS` is complexity only (no profiling), `TS` is a ratio/test-run result, not
  fault-detection power (Inozemtseva & Holmes 2014).

### 14.2 Known implementation limitations

1. **Workspace AIS is always 100 and TS is always 70** (§6.3) — those two components cannot distinguish snippets.
2. **Saturation** — complexity ≤ 10, function length ≤ 25, coupling ≤ 8 and duplication ≈ 0 all score 100.
3. **Java/Go/Python get no ESLint-style findings**; their MS rests on duplication and function length.
4. **Coupling is 0 for Java/Go** (imports do not resolve to sampled files) and covers only the sampled files elsewhere.
5. **Duplication** finds exact/renamed clones only and is near 0 for single short snippets.
6. **OWASP scanner** is pattern-based; no taint tracking; only a subset of categories.
7. **Function length** counts physical lines including comments/blank lines.
8. **LLM inputs** (`aiQualityScore`, `aiAntiPatternCount`, comparison winner, refactor text) are non-deterministic, truncated, and
   unvalidated against ground truth.
9. **TDRI hour constants** are illustrative.
10. **Weight profiles are mutable** and not versioned (the used weights are snapshotted per evaluation).

### 14.3 Threats to validity

| Type | Threat |
|---|---|
| Construct | A metric may not measure the quality attribute it is mapped to (e.g. documentation *presence* vs *usefulness*) |
| Internal | Saturation and default values can make unlike code score alike; the 70 default conflates "unknown" with "good" |
| External | Thresholds were not calibrated on the languages/domains users submit |
| Conclusion | Equal-weight averaging inside components and linear penalties are untested assumptions |

### 14.4 Recommended next steps

- Pass architecture counts into the Workspace metric set so AIS reflects cycles/god classes in a snippet; consider a
  missing-data model (drop the component and renormalise weights) instead of the constant 70.
- Calibrate thresholds from a benchmark corpus (Alves et al. 2010) and replace the heuristic hour constants with measured data.
- Run a validation study correlating ECQS with defect/effort data on open-source projects.
- Evaluate the LLM comparison in **both orders** and report *tie* when they disagree; add self-consistency sampling.
- Add Type-3 clone detection, cognitive complexity, and true taint analysis.
- Version weight profiles and store the profile id with each evaluation.

---

## 15. References

† = bibliographic details (venue/pages/authors) checked against DBLP, publisher or author pages when this document was
written. Entries without † are standard references cited from the literature; verify DOIs before using them in a formal publication.

### Software metrics and maintainability

1. McCabe, T. J. (1976). A complexity measure. *IEEE Transactions on Software Engineering*, SE-2(4), 308–320. doi:10.1109/TSE.1976.233837
2. Watson, A. H., & McCabe, T. J. (1996). *Structured Testing: A Testing Methodology Using the Cyclomatic Complexity Metric*. NIST Special Publication 500-235. doi:10.6028/NIST.SP.500-235 †
3. Landman, D., Serebrenik, A., Bouwers, E., & Vinju, J. J. (2016). Empirical analysis of the relationship between CC and SLOC in a large corpus of Java methods and C functions. *Journal of Software: Evolution and Process*, 28(7), 589–618. †
4. Halstead, M. H. (1977). *Elements of Software Science*. Elsevier North-Holland.
5. Oman, P., & Hagemeister, J. (1992). Metrics for assessing a software system's maintainability. *Proc. IEEE International Conference on Software Maintenance (ICSM)*, 337–344. doi:10.1109/ICSM.1992.242525 †
6. Coleman, D., Ash, D., Lowther, B., & Oman, P. (1994). Using metrics to evaluate software system maintainability. *IEEE Computer*, 27(8), 44–49.
7. Heitlager, I., Kuipers, T., & Visser, J. (2007). A practical model for measuring maintainability. *Proc. 6th International Conference on the Quality of Information and Communications Technology (QUATIC)*, 30–39. †
8. Alves, T. L., Ypma, C., & Visser, J. (2010). Deriving metric thresholds from benchmark data. *Proc. IEEE ICSM*, 1–10. †
9. Baggen, R., Correia, J. P., Schill, K., & Visser, J. (2012). Standardized code quality benchmarking for improving software maintainability. *Software Quality Journal*, 20(2), 287–307. †

### Coupling, cohesion, architecture and design flaws

10. Stevens, W. P., Myers, G. J., & Constantine, L. L. (1974). Structured design. *IBM Systems Journal*, 13(2), 115–139.
11. Chidamber, S. R., & Kemerer, C. F. (1994). A metrics suite for object oriented design. *IEEE Transactions on Software Engineering*, 20(6), 476–493. doi:10.1109/32.295895
12. Briand, L. C., Daly, J. W., & Wüst, J. (1999). A unified framework for coupling measurement in object-oriented systems. *IEEE Transactions on Software Engineering*, 25(1), 91–121. doi:10.1109/32.748920 †
13. Martin, R. C. (2003). *Agile Software Development: Principles, Patterns, and Practices*. Prentice Hall.
14. Tarjan, R. (1972). Depth-first search and linear graph algorithms. *SIAM Journal on Computing*, 1(2), 146–160. doi:10.1137/0201010
15. Oyetoyan, T. D., Cruzes, D. S., & Conradi, R. (2013). A study of cyclic dependencies on defect profile of software components. *Journal of Systems and Software*, 86(12), 3162–3182. doi:10.1016/j.jss.2013.07.039 †
16. Riel, A. J. (1996). *Object-Oriented Design Heuristics*. Addison-Wesley.
17. Marinescu, R. (2004). Detection strategies: Metrics-based rules for detecting design flaws. *Proc. IEEE ICSM*. †
18. Lanza, M., & Marinescu, R. (2006). *Object-Oriented Metrics in Practice*. Springer.
19. Lehman, M. M. (1980). Programs, life cycles, and laws of software evolution. *Proceedings of the IEEE*, 68(9), 1060–1076.

### Duplication and clone detection

20. Broder, A. Z. (1997). On the resemblance and containment of documents. *Proc. Compression and Complexity of Sequences*; also SRC Technical Note 1997-015. †
21. Kamiya, T., Kusumoto, S., & Inoue, K. (2002). CCFinder: A multilinguistic token-based code clone detection system for large scale source code. *IEEE Transactions on Software Engineering*, 28(7), 654–670. doi:10.1109/TSE.2002.1019480 †
22. Roy, C. K., & Cordy, J. R. (2007). *A Survey on Software Clone Detection Research*. Technical Report 2007-541, Queen's University.
23. Juergens, E., Deissenboeck, F., Hummel, B., & Wagner, S. (2009). Do code clones matter? *Proc. 31st International Conference on Software Engineering (ICSE)*, 485–495. doi:10.1109/ICSE.2009.5070547 †

### Security

24. OWASP Foundation (2021). *OWASP Top 10 – 2021*. https://owasp.org/Top10/
25. MITRE. *Common Weakness Enumeration (CWE)*. https://cwe.mitre.org/
26. Shannon, C. E. (1948). A mathematical theory of communication. *Bell System Technical Journal*, 27(3), 379–423.
27. Meli, M., McNiece, M. R., & Reaves, B. (2019). How bad can it git? Characterizing secret leakage in public GitHub repositories. *Proc. Network and Distributed System Security Symposium (NDSS)*. †
28. Chess, B., & McGraw, G. (2004). Static analysis for security. *IEEE Security & Privacy*, 2(6), 76–79.
29. Provos, N., & Mazières, D. (1999). A future-adaptable password scheme. *Proc. USENIX Annual Technical Conference*, 81–91.
30. Jones, M., Bradley, J., & Sakimura, N. (2015). *JSON Web Token (JWT)*. RFC 7519.

### Testing, documentation and operational signals

31. Zaidman, A., Van Rompaey, B., van Deursen, A., & Demeyer, S. (2011). Studying the co-evolution of production and test code in open source and industrial developer test processes through repository mining. *Empirical Software Engineering*, 16(3), 325–364. †
32. Mockus, A., Nagappan, N., & Dinh-Trong, T. T. (2009). Test coverage and post-verification defects: A multiple case study. *Proc. ESEM*, 291–301. †
33. Inozemtseva, L., & Holmes, R. (2014). Coverage is not strongly correlated with test suite effectiveness. *Proc. ICSE*, 435–445. †
34. de Souza, S. C. B., Anquetil, N., & de Oliveira, K. M. (2005). A study of the documentation essential to software maintenance. *Proc. 23rd Annual International Conference on Design of Communication (SIGDOC)*, 68–75. doi:10.1145/1085313.1085331 †
35. Yuan, D., Park, S., & Zhou, Y. (2012). Characterizing logging practices in open-source software. *Proc. ICSE*. †

### Quality models, aggregation and technical debt

36. ISO/IEC 25010:2011 (revised 2023). *Systems and software engineering — Systems and software Quality Requirements and Evaluation (SQuaRE) — System and software quality models*.
37. Wagner, S., Goeb, A., Heinemann, L., Kläs, M., Lampasona, C., Lochmann, K., et al. (2015). Operationalised product quality models and assessment: The Quamoco approach. *Information and Software Technology*, 62, 101–123. doi:10.1016/j.infsof.2015.02.009 †
38. Keeney, R. L., & Raiffa, H. (1976). *Decisions with Multiple Objectives: Preferences and Value Tradeoffs*. Wiley.
39. Triantaphyllou, E. (2000). *Multi-Criteria Decision Making Methods: A Comparative Study*. Kluwer Academic.
40. Saaty, T. L. (1990). How to make a decision: The analytic hierarchy process. *European Journal of Operational Research*, 48(1), 9–26.
41. Cunningham, W. (1992). The WyCash portfolio management system. *OOPSLA '92 Experience Report*.
42. Letouzey, J.-L. (2012). The SQALE method for evaluating technical debt. *Proc. 3rd International Workshop on Managing Technical Debt (MTD)*. doi:10.1109/MTD.2012.6225997 (title/pages to be confirmed)

### Refactoring and LLMs

43. Opdyke, W. F. (1992). *Refactoring Object-Oriented Frameworks*. PhD thesis, University of Illinois at Urbana-Champaign.
44. Fowler, M. (2018). *Refactoring: Improving the Design of Existing Code* (2nd ed.). Addison-Wesley.
45. Mens, T., & Tourwé, T. (2004). A survey of software refactoring. *IEEE Transactions on Software Engineering*, 30(2), 126–139. doi:10.1109/TSE.2004.1265817 †
46. Zheng, L., Chiang, W.-L., Sheng, Y., Zhuang, S., Wu, Z., Zhuang, Y., et al. (2023). Judging LLM-as-a-judge with MT-Bench and Chatbot Arena. *Advances in Neural Information Processing Systems 36 (Datasets and Benchmarks)*. arXiv:2306.05685 †
47. Ji, Z., Lee, N., Frieske, R., Yu, T., Su, D., Xu, Y., et al. (2023). Survey of hallucination in natural language generation. *ACM Computing Surveys*, 55(12). arXiv:2202.03629 (ACM volume/pages to be confirmed) †

### Algorithms

48. Fisher, R. A., & Yates, F. (1938). *Statistical Tables for Biological, Agricultural and Medical Research*. Oliver & Boyd.
49. Durstenfeld, R. (1964). Algorithm 235: Random permutation. *Communications of the ACM*, 7(7), 420.

---

## 16. Appendices

### 16.1 API reference (principal endpoints)

All endpoints are under `/api`. **Auth** = bearer JWT required.

| Method & path | Auth | Purpose |
|---|---|---|
| `GET /health` | – | Liveness |
| `GET /config` | – | Feature flags (`repoAnalysisEnabled`) |
| `POST /auth/register`, `POST /auth/login` | – | Create account / sign in → `{user, token}` |
| `GET /workspace/supported-languages` | ✔ | Languages for static analysis, manifests, dynamic runners |
| `POST /workspace/static-analysis` | ✔ | ECQS report for one source |
| `POST /workspace/dynamic-analysis` | ✔ | Sandboxed execution |
| `POST /workspace/refactor` | ✔ | LLM suggestions (≤ 10) |
| `POST /workspace/compare` | ✔ | Pairwise comparison |
| `POST /workspace/fetch-source` | ✔ | Safe URL fetch |
| `POST /workspace/uploads` · `POST /workspace/uploads/read` | ✔ | File/ZIP upload to S3 · open ZIP entries |
| `GET /workspace-history/page` | ✔ | Paged list with `total` (`page`, `pageSize`, `kind`, `deleted`) |
| `GET /workspace-history` · `/analytics` · `/:id` | ✔ | Plain list · dashboard aggregates (with best/latest run ids) · one run |
| `DELETE /workspace-history/:id` · `POST /:id/restore` · `DELETE /:id/permanent` | ✔ | Soft delete · restore · purge |
| `GET/POST /weight-profiles` · `PATCH/DELETE /:id` · `PUT /:id/default` | ✔ | Manage the caller's profiles |
| `POST /submissions` · `GET /submissions/:id` | ✔ | Repo analysis intake (flag-gated) |
| `GET /analyses/:id` … | ✔ | Analysis status/detail |
| `POST /evaluations` · `GET /evaluations/:analysisId` | ✔ | Compute / read ECQS for an analysis |
| `POST/GET /reports/:analysisId` | ✔ | Generate / fetch report (owner only) |

### 16.2 Limits at a glance

| Item | Limit |
|---|---|
| Source code per editor | 200,000 characters |
| Uploaded source file | 200 KB; ZIP 10 MB, ≤ 1,000 entries, ≤ 4 paths per read |
| URL fetch | 300,000 characters, 10 s |
| Uploads | 20 / minute / user |
| JSON request body | 1 MB |
| LLM input per source (Workspace) | 6,000 characters |
| Refactor suggestions | ≤ 10 per request |
| Snippet sandbox | 30 s, 512 MB, no network, 10,000 output chars |
| Repo sandbox | 120 s |
| Repo static sample | 40–60 files, 20 KB per file |
| Repo AI sample | 10–15 hotspot files, ≤ 100 KB total, ≤ 8 KB per file |
| Session | 1 hour |
| History page | 50 (max 100) |

### 16.3 Glossary

| Term | Meaning |
|---|---|
| ECQS | Enterprise Code Quality Score, the weighted composite (0–100) |
| MS / AIS / SS / TS / DS / PS | Maintainability, Architectural Integrity, Security, Testing, Documentation, Performance scores |
| Signal / metric | A raw measurement extracted from code (`Metric` row) |
| Normalisation | Mapping a raw metric to a 0–100 "higher is better" score |
| Profile | A named weight vector used in the ECQS sum |
| Hotspot | A sampled file ranked most likely to benefit from AI review |
| WSM / MCDA | Weighted sum model / multi-criteria decision analysis |
| SCC | Strongly connected component (cycle cluster in the import graph) |
| MCI / TDRI / PRI | Maintainability Confidence / Technical Debt Risk / Production Readiness indices |
| Soft delete | Marking a run `deletedAt` so it is hidden but restorable until purged |

### 16.4 Where to change what

| To change… | Edit |
|---|---|
| A normalisation threshold or slope | `modules/scoring/signal-category-map.ts` **and bump `METRIC_VERSION`** |
| The ECQS formula or AIS penalties | `modules/scoring/scoring.service.ts` |
| Seeded profile values | `SEED_PROFILES` in `modules/weight-profiles/weight-profiles.service.ts` (affects only new users) |
| ESLint rule set | `infrastructure/static-analysis/eslint-analyzer.ts` |
| OWASP / secret detectors | `infrastructure/security/owasp-patterns.ts`, `infrastructure/signals/security-signals.ts` |
| LLM prompts and schemas | `infrastructure/ai/code-review-chain.ts` |
| Upload / ZIP limits | `modules/workspace/upload/zip-extract.ts` and the mirrored constants in `frontend/app/composables/useSourceUpload.ts` |
| Language detection | `frontend/app/utils/detect-language.ts` |
