# ECQS Platform: Technical Documentation

| |                                                                                                                                                                                                                  |
|---|------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| **Product** | Enterprise Code Quality Score(ECQS) Platform                                                                                                                                                                     |
| **Document version** | 1.1 · 2026-10-19                                                                                                                                                                                                 |
| **Audience** | Maintainers, methodology reviewers, researchers reproducing or critiquing the scores                                                                                                                             |
| **Pipeline versions** | analysis 1.0.0 · sampling 1.0.0 · metric 1.1.0 · weight 1.0.0                                                                                                                                                    |

> The behaviour described here has been validated against the source; file paths are given for verification. Where the specification and the code differ, see [§6.8](#68-specification-vs-implementation). The references in [§15](#15-references) support the *ideas* behind each formula; they do not validate the ECQS score as a whole ([§14](#14-validity-limitations-and-future-work)).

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

ECQS turns source code into a **0–100 quality score** plus the evidence behind it. The released flow is the **Workspace**; whole-repository analysis is feature-flagged, not part of this release, and documented on its own page: [Repo Analysis](/docs/repo-analysis).

| Flow | Input | Execution | Persistence |
|---|---|---|---|
| **Workspace** | Pasted code, file, ZIP entry or URL; up to two sources (A, B) | Synchronous request/response | `WorkspaceRun` (per user, soft-deletable) |

Capabilities:

- **Static analysis**: ESLint, AST signals, OWASP-style patterns, secrets, deprecated/insecure APIs, dependency CVEs.
- **Dynamic analysis**: runs the snippet in a locked-down Docker sandbox.
- **ECQS score**: weighted composite of six components (§6), re-weightable by **profile** (§7).
- **Refactor**: an LLM proposes up to ten fixes, reviewed as conflict blocks (§8).
- **Comparison**: deterministic ECQS for two sources plus an LLM verdict (§9).
- **History & dashboard**: saved, reopenable runs and aggregate scores (§10).

### 1.1 Design principles

1. **Deterministic first.** Every number in the score comes from deterministic code; the LLM supplies text only (refactor suggestions and comparison verdicts).
2. **One scoring engine.** Every flow scores through `scoring.service.ts`.
3. **Re-weighting is free.** Profiles change only the final sum, never the analysis (§7.4).
4. **Fail visibly.** Readable errors (§11.4) and progress on every long operation.
5. **Isolation by default.** Untrusted code runs only in a network-less, resource-limited container (§12).

---

## 2. System architecture

### 2.1 Context

```mermaid
flowchart LR
    U[Browser] -->|REST · Bearer JWT| FE[Nuxt 4 frontend :3002]
    FE --> API[Express API :3000]
    API --> PG[(PostgreSQL 16)]
    API --> S3[(S3 workspace-uploads/)]
    API -->|dockerode| SBX[[Docker sandbox]]
    API -->|LangChain| LLM{{Groq LLM}}
    API --> OSV{{OSV.dev}}
    API -->|safe-fetch| WEB{{GitHub · GitLab · Bitbucket}}
```

### 2.2 Processes

| Process | Command | Role |
|---|---|---|
| Frontend | `npm run dev:frontend` (:3002) | SSR + SPA |
| API | `npm run dev:backend` (:3000) | All endpoints; runs Workspace analysis in-process |
| Worker | `npm run dev:worker` | Repo Analysis queues only ([Repo Analysis](/docs/repo-analysis)) |
| PostgreSQL | Local install (5432) | Primary store |
| Redis | `docker compose` (6380) | Job store (Repo Analysis) |

`npm run dev` starts everything via `concurrently`.

### 2.3 Technology stack

| Layer | Technology |
|---|---|
| Frontend | Nuxt 4.5, Vue 3.5, Pinia, Tailwind CSS; CodeMirror 6; Chart.js; `html2canvas` + `jsPDF` |
| API | Node.js, Express, `helmet`, `cors`, Zod |
| Data | Prisma 5 on PostgreSQL; BullMQ on Redis (3 attempts, 5 s exponential back-off) |
| Analysis | Tree-sitter (one grammar per language, behind `LanguageProfile`); ESLint `Linter` + `@typescript-eslint/parser` (JS/TS only) |
| Sandbox | Docker via `dockerode`, image `ecqs-dynamic-sandbox` (Node 20, JDK, Python, Go, gcc, .NET, PHP) |
| LLM | LangChain `ChatGroq`, `openai/gpt-oss-120b` (`LLM_MODEL` overrides), Zod structured output |
| Storage / auth | AWS S3 or compatible (`S3_ENDPOINT`); JWT (1 h), `bcryptjs` (10 rounds) |

### 2.4 Backend layout

```
backend/src
├── app.ts · index.ts        Express app, error handler, listener
├── modules/                 routes → controller → service (+ Zod types)
│   ├── auth · users · projects · submissions · analysis · evaluation
│   ├── scoring/             formula, normalisation map, MCI/TDRI/PRI
│   ├── weight-profiles/     per-user profiles
│   ├── workspace/           static, dynamic, refactor, compare, fetch-source, uploads
│   ├── workspace-history/   saved runs, paging, analytics
│   └── reporting · config
├── infrastructure/          parsing · signals · security · static-analysis · sandbox
│                            sampling · ai · net · storage · database · redis · email
├── queues/ · workers/       BullMQ definitions; static, dynamic, ai workers
└── shared/                  feature flags, pipeline versions, HTTP error helpers
```

### 2.5 Request conventions

- **Layering:** routes (`requireAuth`) → controller (Zod, error mapping) → service.
- **Auth:** every router except `/api/auth` and `/api/config` verifies a bearer JWT and sets `req.user = { sub, email }`.
- **Ownership:** resources are scoped by `req.user.sub`; someone else's resource is a **404**, never 403, so ids cannot be probed.
- **Errors:** JSON `{ error, code?, details? }`: Zod → 400 with a readable sentence, bad JSON → 400, body > 1 MB → 413, anything else → generic 500 (details in logs only).
- **Rate limit:** uploads only, 20/min/user → 429.

### 2.6 Configuration

| Variable | Purpose |
|---|---|
| `DATABASE_URL`, `REDIS_URL`, `PORT` | Data stores, API port (3000) |
| `JWT_SECRET` | Session signing (required) |
| `LLM_API_KEY`, `LLM_MODEL` | LLM access / model override |
| `AWS_REGION`, `S3_BUCKET`, `S3_ROOT`, `S3_ENDPOINT` | Upload storage |
| `SANDBOX_TIMEOUT_SECONDS` (120) · `SANDBOX_SNIPPET_TIMEOUT_SECONDS` (30) · `SANDBOX_MEMORY_MB` (512) | Sandbox limits |
| `REPO_ANALYSIS_ENABLED` | Enables [Repo Analysis](/docs/repo-analysis) and its UI |
| `NUXT_PUBLIC_API_BASE` | Frontend → API URL |

### 2.7 Version stamps

`shared/pipeline-versions.ts` defines `ANALYSIS_VERSION`, `SAMPLING_VERSION`, `WEIGHT_VERSION` (1.0.0) and `METRIC_VERSION` (**1.1.0**). They are stored on `Analysis`, `Evaluation` and `ECQSScore` so that "same commit + same versions ⇒ same sample and score" is auditable.

- Bump `METRIC_VERSION` whenever a normalisation formula in `signal-definitions.ts` changes. The method registry hashes every formula, and `method-registry.test.ts` fails until the method's version is bumped and `method-registry.lock.json` is regenerated.
- 1.1.0 added `apiHazardPenalty` (§5.2.5), so 1.0.0 and 1.1.0 scores are not directly comparable.

---

## 3. Data model

```mermaid
erDiagram
    User ||--o{ WorkspaceRun : "userId"
    User ||--o{ AnalysisConfiguration : "weight profiles"
```

| Model | Purpose | Notable fields |
|---|---|---|
| `User` | Account | `email` (unique, lower-case), `passwordHash` |
| `WorkspaceRun` | Saved Workspace action | `kind` (static/dynamic/compare/refactor), `sourceA/B`, `result`, `deletedAt` |
| `AnalysisConfiguration` | Weight profile | `weights`, `isDefault`, `userId` |

The repo-analysis tables (`Project`, `Submission`, `Analysis`, `Metric`, `Evaluation`, `ECQSScore`) are described on the [Repo Analysis](/docs/repo-analysis) page.

---

## 4. Source acquisition and the Workspace

`/workspace/compare` has two editors (A and B), an input-mode selector, analysis actions, a results area and a comparison/refactor drawer.

### 4.1 Input modes and limits

| Mode | Mechanism | Limits |
|---|---|---|
| **Paste** | CodeMirror | ≤ 200,000 characters (UI blocks; server re-validates) |
| **File** | `POST /workspace/uploads` | ≤ 200 KB, UTF-8 text, known extension |
| **ZIP** | Upload, then `POST /workspace/uploads/read` | ≤ 10 MB, ≤ 1,000 entries, ≤ 4 paths per read; large/non-text entries listed as skipped |
| **URL** | `POST /workspace/fetch-source` | `http(s)` only, ≤ 300,000 characters, 10 s; blob URLs rewritten to raw; SSRF-protected (§12) |

Uploads go through the **API** to S3 (`[<S3_ROOT>/]workspace-uploads/<userId>/<uuid>.<ext>`), so the bucket needs no CORS or public access. ZIPs are listed without decompression (zip-bomb safe) and entry paths are normalised.

### 4.2 Language detection

`detectLanguage(filename, code)` in `frontend/app/utils/detect-language.ts`:

1. **Extension** wins if known.
2. **Marker sniffing**, in order: PHP → Java → C# → C++ → Python → JavaScript/TypeScript → TypeScript-only.
3. **Fallback:** `highlight.js` auto-detect over a restricted set (PHP/XML excluded).

Markers come first because auto-detection misreads short snippets (`def f():` as Ruby). A manual override pins the language until reset; loading new code via upload or URL clears it.

### 4.3 State persistence

`stores/workspace.ts` holds sources, results, input mode, URLs and profile, mirrored to `sessionStorage` (debounced 400 ms). It is cleared on logout and by **Clear workspace** (which keeps the profile).

**Results are cleared when code changes.** Any change to a side's code or pinned language (typing, paste, file/ZIP/URL, undo/redo, accepting a refactor) removes that side's results and editor markers.

| Result | Cleared by |
|---|---|
| Static / dynamic (per side) | A change to that side |
| Comparison | A change to either side |
| Refactor suggestion | A change to its own side, except the refactor workflow's own edits |

Opening a saved run or restoring after refresh sets code and result together, so nothing is cleared (`invalidateSide`, `restoringState` in `compare.vue`). Cleared results stay in History.

### 4.4 Actions and targets

Static and dynamic analysis target *Both / A / B*; Refactor targets one side (default A); Compare uses both. A disabled button states why (empty or oversize source).

---

## 5. Analysis system design

### 5.1 Workspace static analysis

```mermaid
sequenceDiagram
    participant UI as Browser
    participant API as workspace.controller
    participant SVC as analyzeStatic
    participant DB as PostgreSQL
    UI->>API: POST /workspace/static-analysis
    API->>DB: resolve weights (profile or default)
    API->>SVC: code, language, filename, weights
    SVC->>SVC: ESLint (JS/TS) · Tree-sitter signals
    SVC->>SVC: OWASP · secrets · API hazards · OSV (manifests)
    SVC->>SVC: metrics → component scores → ECQS
    API->>DB: save WorkspaceRun (best-effort)
    API-->>UI: result + runId
```

- The snippet becomes a one-file `SampledFile`, the shape the repo pipeline uses, so the extractors are shared.
- `supported: false` means only "no ESLint rules for this language"; all other signals still run.
- A failed history save returns the result with `runId: null`.

### 5.2 Signal extraction

AST extractors share `infrastructure/parsing`: one Tree-sitter tree per file, with a `LanguageProfile` naming node types for JS/TS, Python, Java, Go, C, C++, C# and PHP. A syntax error in any of them (tree-sitter `ERROR`/`MISSING` nodes; ESLint's parser for JS/TS) is reported as a `syntax-error` finding. A language outside this list is refused with a 400 rather than analysed as plain text.

#### 5.2.1 Cyclomatic complexity: `complexity-signals.ts`

$$CC(f) = 1 + \#\{\text{branch nodes and short-circuit operators inside } f\}$$

Nested functions are scored separately. Outputs: mean, max and `functionsOverThreshold` ($CC > 15$). This is McCabe's $v(G) = \pi + 1$ (McCabe 1976).

#### 5.2.2 Function length: `maintainability-signals.ts`

`avgFunctionLength` = mean physical lines per function (blank and comment lines included).

#### 5.2.3 Duplication: `maintainability-signals.ts`

Token-shingle clone proxy: per function, map tokens (identifiers → `ID`, literals → `LIT`), slide a window of **k = 8**, hash each (SHA-1), count repeats.

$$\text{duplicationPercent} = 100 \times \frac{\sum_{h : n_h > 1} n_h}{\sum_h n_h}$$

$n_h$ is the number of occurrences of shingle $h$. Exact shingling (Broder 1997; CCFinder, Kamiya et al. 2002) finds Type-1/2 clones only; a short snippet scores near 0.

#### 5.2.4 Documentation coverage: `documentation-signals.ts`

$$\text{docCoveragePercent} = 100 \times \frac{\#\text{functions and classes with a leading doc comment or docstring}}{\#\text{functions and classes}}$$

No declarations ⇒ 100. All declarations count, not only public ones.

#### 5.2.5 Security signals

| Detector | File | Method |
|---|---|---|
| **Secrets** | `signals/security-signals.ts` | AWS key, JWT, PEM formats; credential-named assignments; high-entropy string literals (AST literals only) |
| **OWASP patterns** | `security/owasp-patterns.ts` | AST pattern checks tagged with OWASP Top 10 (2021) and CWE: SQLi (89), XSS via `innerHTML` (79), path traversal (22), deserialisation (502), SSRF (918), hard-coded credentials (798), command injection (78) |
| **Deprecated & insecure APIs** | `security/api-hazards.ts`, `api-hazard-rules.ts` | 59-rule catalogue (provisional, pending security review) matched on the AST |
| **Dependency CVEs** | `security/osv-client.ts` | Manifest detection → OSV.dev per package/version → critical/high/medium |
| **ESLint** | `static-analysis/eslint-analyzer.ts` | 12 core rules (`no-undef`, `no-unused-vars`, `no-eval`, `eqeqeq`, …); severity 2 = error, 1 = warning |

**Entropy** (Shannon 1948), for string $s$ with character frequencies $p(x)$:

$$H(s) = -\sum_x p(x)\,\log_2 p(x)$$

A literal is flagged at length ≥ 20 and $H \ge 4.0$ bits/char (a heuristic, §14). The OWASP scanner is pattern-based, not taint analysis, so it has false positives and negatives.

**API hazards.** Rules per language: JS/TS 13, Python 13, Java 8, Go 8, C/C++ 8 (+2 C++-only), C# 7; e.g. `new Buffer()`, `crypto.createCipher`, `datetime.utcnow()`, `Thread.stop`, `InsecureSkipVerify`, `gets`/`strcpy`, `std::auto_ptr`, `BinaryFormatter`.

| Aspect | Rule |
|---|---|
| Finding | `{ruleId, category, severity, cweId, file, line, column, snippet, title, message, remediation, replacement?, deprecatedSince?, removedIn?, confidence}` |
| Categories | `deprecated`, `insecure-api`, `weak-crypto`, `unsafe-memory`, `insecure-config` |
| Precision | "Weak random" rules fire only when bound to a secret-like name (`token`, `key`, `nonce`, …); constant `eval`/`exec` arguments and `usedforsecurity=False` are ignored |
| No double counting | Patterns OWASP already reports (`yaml.load`, `shell=True`, `Runtime.exec`, `exec.Command`, `innerHTML`) are excluded |
| Score | $\text{apiHazardPenalty} = \min(100, \sum w)$, with $w$ = critical 25, high 15, medium 8, low 3 (§6.3) |
| Limits | Syntactic only: no types or data flow; version metadata is hand-maintained; `confidence: medium` marks noisy rules |

### 5.3 Dynamic analysis

`POST /workspace/dynamic-analysis` → `runSnippet`:

| Language | Command |
|---|---|
| JavaScript / TypeScript | `node` / `tsx` |
| Python / Go | `python3` / `go run` |
| Java | `java snippet.java` |
| C / C++ | `gcc` / `g++`, then run |
| C# | scaffolded project, `dotnet run` |
| PHP | `php snippet.php` |

- **Limits:** no network, 512 MB, 1 vCPU, 128 PIDs, 10,000 output characters, container removed afterwards.
- **Timeout:** wrapped in `timeout <N>s`; exit 124/137 → `timedOut: true`; a hang guard (+15 s) kills stuck containers.
- **Errors:** Docker unreachable → 503; unsupported language → `supported: false`.

---

## 6. The ECQS methodology

### 6.1 Definition

$$\boxed{\;\text{ECQS} = w_{MS}\,MS + w_{AIS}\,AIS + w_{SS}\,SS + w_{TS}\,TS + w_{DS}\,DS + w_{PS}\,PS\;}$$

| Symbol | Component | Measures |
|---|---|---|
| $MS$ | Maintainability | Lint hygiene, duplication, function size, coupling, AI quality |
| $AIS$ | Architectural Integrity | Cycles, god classes, AI anti-patterns |
| $SS$ | Security | Secrets, OWASP patterns, deprecated/insecure APIs, CVEs |
| $TS$ | Testing | Test-to-code ratio, test-run outcome |
| $DS$ | Documentation | Doc-comment coverage |
| $PS$ | Performance | Cyclomatic-complexity proxy |

Components are 0–100, higher is better. The default weights (Balanced Default) are $w = (0.25, 0.20, 0.20, 0.15, 0.10, 0.10)$. The server requires each $w_i \in [0,1]$ and $|\sum w_i - 1| < 0.01$.

This is a **weighted sum model** (Keeney & Raiffa 1976): linear and transparent, with $\partial\,\text{ECQS}/\partial\,C_i = w_i$. Its known limit is full compensation: a high component can offset a low one (§14).

### 6.2 Interpretation bands

| ECQS | ≥ 85 | ≥ 70 | ≥ 50 | < 50 |
|---|---|---|---|---|
| Label | Excellent | Good | Fair | Needs Attention |

The same bands label components and signals. They are presentation thresholds, not benchmark-derived.

### 6.3 From raw signals to component scores

```mermaid
flowchart LR
    M[Raw metrics] -->|"σ(v), clamp 0–100"| N[Normalised signals]
    N -->|mean per component| C[MS · SS · TS · DS · PS]
    P[Cycles · god classes · AI anti-patterns] -->|penalty model| A[AIS]
    C --> W[Σ wᵢ·Cᵢ]
    A --> W
    W --> E[ECQS]
```

**Step 1: normalise** each metric $v$ with $\text{clamp}(x) = \min(100, \max(0, x))$ (thresholds are data in `signal-definitions.ts`; `signal-category-map.ts` is the lookup built from them):

| Comp. | Metric (unit) | $\sigma(v)$ | Hits 0 at |
|---|---|---|---|
| MS | `eslintErrorDensity` (/100 LOC) | $\text{clamp}(100 - 20v)$ | 5 |
| MS | `eslintWarningDensity` (/100 LOC) | $\text{clamp}(100 - 10v)$ | 10 |
| MS | `duplicationPercent` | $\text{clamp}(100 - 10v)$ | 10 % |
| MS | `avgFunctionLength` (lines) | $\text{clamp}(100 - 2\max(0, v-25))$ | 75 |
| MS | `avgAfferentCoupling`, `avgEfferentCoupling` | $\text{clamp}(100 - 10\max(0, v-8))$ | 18 |
| MS | `aiQualityScore` (repo only) | $\text{clamp}(v)$ | n/a |
| SS | `secretsFound` | 0 if $v>0$ else 100 | any |
| SS | `owaspFindingsCount` | $\text{clamp}(100 - 20v)$ | 5 |
| SS | `apiHazardPenalty` (0–100 points) | $\text{clamp}(100 - v)$ | 100 pts |
| SS | `dependencyVulnCriticalCount` | $\text{clamp}(100 - 50v)$ | 2 |
| SS | `dependencyVulnHighCount` | $\text{clamp}(100 - 20v)$ | 5 |
| SS | `dependencyVulnMediumCount` | $\text{clamp}(100 - 5v)$ | 20 |
| TS | `testToCodeRatio` (test ÷ prod LOC) | $\text{clamp}(100\,v/0.5)$ | 0 (full at ≥ 0.5) |
| TS | `dynamicAnalysisSuccess` (0/100) | $\text{clamp}(v)$ | n/a |
| DS | `docCoveragePercent` | $\text{clamp}(v)$ | n/a |
| PS | `avgCyclomaticComplexity` | $\text{clamp}(100 - 6.67\max(0, v-10))$ | 25 |

The "grace" offsets (25 lines, coupling 8, $CC$ 10) are the specification's benchmark thresholds; below them a signal scores 100. Coupling, `aiQualityScore`, `testToCodeRatio` and `dynamicAnalysisSuccess` come only from [Repo Analysis](/docs/repo-analysis).

`apiHazardPenalty` is already a penalty: $v = \min(100,\ 25\,n_{crit} + 15\,n_{high} + 8\,n_{med} + 3\,n_{low})$. It enters the Security *average*, so one high finding lowers $\sigma$ to 85 and Security by 2.5 points (six signals), against about 17 for a hard-coded secret.

**Step 2: aggregate.** Every component except AIS is the mean of its available signals:

$$C = \frac{1}{|S_C|}\sum_{m \in S_C} \sigma_m(v_m), \qquad C = 70 \text{ if } S_C = \varnothing$$

70 is a neutral default; a component with no signal (e.g. $TS$ for a snippet) adds a constant $70\,w_C$ and never differentiates two inputs.

**Step 3: Architectural Integrity** is a penalty model:

$$AIS = \text{clamp}\big(100 - 10\,\text{CircularDeps} - 15\,\text{GodClasses} - 8\,\text{AIAntiPatterns}\big)$$

The specification's $-5 \times \text{LayerViolations}$ term is always 0 (no layer map is collected).

**Signals by flow**

| Component | Workspace snippet | Repo Analysis |
|---|---|---|
| MS | ESLint densities, duplication, function length | + coupling, `aiQualityScore` |
| AIS | **always 100** (counts are computed but not passed in) | cycles, god classes, AI anti-patterns |
| SS | secrets, OWASP, API hazards, CVEs | same |
| TS | **70** (no tests) | test ratio, test-run result |
| DS · PS | doc coverage · mean complexity | same |

So in the Workspace only MS, SS, DS and PS can differ between two snippets (§14.2).

### 6.4 Companion indices

MCI, TDRI and PRI are computed only for repo analyses; their formulas are on the [Repo Analysis page](/docs/repo-analysis#62-companion-indices).

### 6.5 Worked example

Illustrative metrics, evaluated with the real `scoring.service.ts` functions:

| Metric | Raw | $\sigma$ |
|---|---|---|
| eslintErrorDensity · eslintWarningDensity | 0.5 · 2 | 90 · 80 |
| duplicationPercent · avgFunctionLength | 6 · 40 | 40 · 70 |
| avgEfferentCoupling · avgAfferentCoupling | 10 · 4 | 80 · 100 |
| **MS** = mean of the six | | **76.67** |
| secrets · owasp · crit · high · medium · apiHazardPenalty | 0 · 1 · 0 · 1 · 2 · 0 | 100 · 80 · 100 · 80 · 90 · 100 → **SS 91.67** |
| testToCodeRatio · dynamicAnalysisSuccess | 0.3 · 100 | 60 · 100 → **TS 80.00** |
| docCoveragePercent | 50 | **DS 50.00** |
| avgCyclomaticComplexity | 14 | 100 − 6.67 × 4 = **PS 73.32** |
| cycles 1 · god classes 0 · AI anti-patterns 1 | | 100 − 10 − 8 = **AIS 82.00** |

$$\text{ECQS} = 0.25(76.67) + 0.20(82) + 0.20(91.67) + 0.15(80) + 0.10(50) + 0.10(73.32) = \mathbf{78.23}\ (\text{Good})$$

Under **Security-Critical** $(0.20, 0.25, 0.35, 0.10, 0.05, 0.05)$ the same evidence scores **82.08**. The perfect sixth Security signal lifts SS from 90.00 (v1.0.0) to 91.67 by averaging alone.

### 6.6 Properties

- **Bounded, monotone**: each $\sigma$ is clamped and never improves as defects rise.
- **Saturating**: below the grace thresholds signals score 100, so CC 1 and CC 10 score the same.
- **Explainable**: `breakdown` returns each component's value, weight and contribution, plus every metric's normalised score.
- **Reproducible**: deterministic extractors, seeded sampler, version stamps. The two LLM inputs (`aiQualityScore`, `aiAntiPatternCount`) are not.

### 6.7 Academic grounding

| Element | Basis | Caveat |
|---|---|---|
| Cyclomatic complexity | McCabe 1976; Watson & McCabe 1996 (limit of 10) | Adds limited information once size is controlled (Landman et al. 2016) |
| Threshold / risk-band scoring | Heitlager et al. 2007; Alves et al. 2010; Baggen et al. 2012 | ECQS thresholds come from the spec, not benchmark derivation |
| Function size | Heitlager et al. 2007 | 25-line grace and slope are heuristic |
| Maintainability Index | Oman & Hagemeister 1992; Coleman et al. 1994 | No Halstead term; index contested as a single number |
| Duplication | Juergens et al. 2009; Kamiya et al. 2002; Broder 1997; Roy & Cordy 2007 | Type-1/2 only; 10 % cut-off heuristic |
| Coupling | Stevens et al. 1974; Chidamber & Kemerer 1994; Briand et al. 1999; Martin 2003 | Threshold 8 from spec; JS/TS/Python only |
| Cycles | Tarjan 1972; Martin 2003; Oyetoyan et al. 2013 | Penalty of 10 per cycle is a design choice |
| God class | Riel 1996; Marinescu 2004; Lanza & Marinescu 2006; Fowler 2018 | Detection strategies have modest accuracy; no WMC |
| AIS penalties (10/15/8) | Fowler 2018 (qualitative) | Not empirically derived |
| Documentation | de Souza et al. 2005 | Coverage ≠ quality |
| Secrets / entropy | Shannon 1948; Meli et al. 2019 | 4.0 bits / 20 chars is heuristic |
| OWASP / CWE | OWASP Top 10 (2021); MITRE CWE; Chess & McGraw 2004 | Patterns ≠ taint analysis |
| Test ratio | Zaidman et al. 2011; Mockus et al. 2009 | Coverage weakly tracks effectiveness (Inozemtseva & Holmes 2014) |
| Logging / error handling | Yuan et al. 2012 | Per-file presence is crude |
| Weighted sum | Keeney & Raiffa 1976; Triantaphyllou 2000; Saaty 1990 | Weights set by judgement, not AHP |
| Quality-model structure | ISO/IEC 25010 (model only, no formulas); Wagner et al. 2015 (Quamoco) | Mapped, not derived: see §6.9. Far smaller than Quamoco |
| Technical debt | Cunningham 1992; Letouzey 2012 (SQALE) | Unit costs illustrative |
| Decay over time | Lehman 1980 | Qualitative |

**Design choices:** penalties are piecewise-linear so each is explainable ("one ESLint error per 100 lines costs 20 points"); the in-component mean is unweighted; 70 is an arbitrary neutral default (dropping the component and renormalising is an alternative).

### 6.8 Specification vs implementation

| Specification item | Status |
|---|---|
| ECQS sum, AIS penalties, MCI/TDRI/PRI | Implemented, with the approximations above |
| Cyclomatic complexity as $E - N + 2P$ | $1 + \text{decisions}$ (equivalent for structured code) |
| Cognitive complexity, nesting, parameter count, WMC, LCOM4, Halstead | Not implemented |
| Type-3 clones | Not implemented (token $k$-gram proxy) |
| Layer violations | Always 0 |
| God class WMC condition | Omitted |
| OWASP: all categories with taint analysis | Subset (A01, A03, A07, A08, A10), no taint |
| Test density, test-reliability smells | Not implemented |
| Public-API doc coverage, comment density, ADRs | Counts all declarations; rest not implemented |
| N+1 detection for performance | Not implemented (complexity only) |
| Deprecated/insecure API detection | **Added** in `METRIC_VERSION` 1.1.0 (§5.2.5) |
| Benchmark repository, BDS | Not implemented |
| Versioned weight profiles | Not versioned; weights snapshotted per evaluation |
| AI hallucination mitigation (spec §7) | Partial: Zod output, verbatim-quote rule, text-match before applying (§8.3) |

### 6.9 Alignment with ISO/IEC 25010

ISO/IEC 25010 is a product quality **model**: 8 characteristics and 31 sub-characteristics (2011 edition). It gives no formulas and no thresholds; measures belong to ISO/IEC 25023 and the evaluation process to ISO/IEC 25040. ECQS therefore claims **alignment with the model, not compliance with the standard**, and does not say its dimensions are "derived from" it. Every ECQS signal is an indirect indicator (a *proxy*) of the sub-characteristic it is mapped to.

Each Workspace result carries an `ecqs.audit.iso25010` block and the report shows it (the ISO/IEC 25010 coverage section, and a tag under each dimension). The block is read-only: no score depends on it.

**Where the six ECQS dimensions sit in the standard**

| ECQS dimension | ISO/IEC 25010 | Relationship |
|---|---|---|
| Maintainability | Maintainability | Same characteristic. Four other ECQS dimensions are also Maintainability sub-characteristics. |
| Architectural Integrity | Maintainability › Modularity | Sub-characteristic. Fixed at 100 in the Workspace, where it is not measured. |
| Security | Security | Same characteristic. Authenticity and non-repudiation are not assessed. |
| Testing | Maintainability › Testability | Proxy: the test-to-code ratio shows tests exist; it does not measure testability. Fixed at 70 in the Workspace. |
| Documentation | none (supports Analysability) | ECQS addition. The standard has no documentation attribute. |
| Complexity (formerly "Performance") | Maintainability › Testability | Proxy. Its only signal is cyclomatic complexity, which is **not** ISO Performance efficiency. |

**What ECQS can reach.** Of the 31 sub-characteristics, 16 have at least one ECQS signal, 2 are reachable with measurement that does not exist yet (authentication patterns, user-supplied tests), and 13 cannot be assessed from source code (they need requirements, users, a user interface or a running environment). Those counts are ECQS's own judgement, recorded with a reason on every sub-characteristic.

| Characteristic | ECQS today |
|---|---|
| Maintainability | Evidence for all five sub-characteristics, spread across five dimensions |
| Security | Confidentiality, integrity, accountability (a weak logging proxy); authenticity planned; non-repudiation out of scope |
| Reliability | Maturity, fault tolerance and recoverability (retry, timeout and cleanup patterns around I/O) as proxies. Error-handling, logging and recovery coverage are extracted but feed the separate PRI index or nothing, not the ECQS total |
| Performance efficiency | Time behaviour (wall-clock) and resource utilization (peak memory and CPU from the container's cgroup) from the sandbox run of Dynamic Analysis; a proxy at snippet scale, includes any compile step. The static report lists them as measured by Dynamic Analysis |
| Portability | Adaptability (hard-coded hosts, absolute paths, fixed ports) and installability (share of dependencies pinned to an exact version in a manifest; a lockfile cannot be seen in a single input) |
| Usability | Accessibility only: markup lint (missing alt text, unlabelled controls, missing page language, clickable divs without a role); not applicable to non-markup input |
| Functional suitability, Compatibility | Not assessable from code (correctness is possible later with user-supplied tests) |

None of the new signals is in the ECQS total. The coverage view lists only the signals a Workspace run can produce (Repo-Analysis-only signals are left out), and a characteristic is shown as *Assessed* when every sub-characteristic ECQS looked at was measured, *Assessed in part* when some could not be, and *Not applicable to this input* when everything it could look at had nothing to evaluate.

**Signal states.** The coverage view reports what happened to each signal: *extracted*, *cannot be extracted* (no rules for the language, a failed lookup) or *not applicable* (no manifest, or Repo Analysis only). One case is shown that the score still treats as measured: ESLint cannot lint non-JavaScript/TypeScript input, yet its densities are passed to the score as zero findings. The report marks these signals "cannot be extracted" and states the stand-in value that was scored. This is disclosure only; the score is unchanged.

**Verification status of the mapping data.** `modules/scoring/quality-model/iso25010-model.ts` records, per sub-characteristic, the public page that listed its name when the model was written. Sub-characteristics with no source (for example Analysability and Testability) come from background knowledge and have **not** been confirmed against an openable source; the UI marks them †. The 2023 edition (Interaction capability, Flexibility, Safety, and some renamed sub-characteristics) is shown only as notes and is not verified. No ISO/IEC 25023 measure identifiers are attached because the standard text could not be consulted. Someone with the purchased standard should check these before the model is cited in a publication.

The 2011 edition also defines a quality-in-use model (effectiveness, efficiency, satisfaction, freedom from risk, context coverage). It needs real users and is outside ECQS.

---

## 7. Weighting profiles

A profile is a named vector $(w_{MS}, w_{AIS}, w_{SS}, w_{TS}, w_{DS}, w_{PS})$ with each $w \in [0,1]$ and $\sum w = 1$ (tolerance 0.01). The UI uses whole percentages and enables **Save** only when each value is 0–100 and the total is 100 % (± 0.5); the API enforces the same.

### 7.1 Seeded profiles

Each user gets five profiles on first use (`ensureSeeded`):

| Profile | MS | AIS | SS | TS | DS | PS | For |
|---|---|---|---|---|---|---|---|
| **Balanced Default** *(initial default)* | 25 | 20 | 20 | 15 | 10 | 10 | Specification weights |
| **Security-Critical** | 20 | 25 | 35 | 10 | 5 | 5 | Fintech, health, government |
| **Legacy Modernisation** | 35 | 30 | 10 | 20 | 5 | 0 | Debt reduction |
| **Startup Velocity** | 20 | 15 | 25 | 30 | 5 | 5 | Fast iteration |
| **Research Default** | 25 | 20 | 20 | 15 | 10 | 10 | Benchmarking |

### 7.2 Rules

- **Per user.** Another user's profile id returns 404 for every operation.
- **One default per user**, set transactionally by `PUT /weight-profiles/:id/default`; the default cannot be deleted (409).
- Name ≤ 100 characters, description ≤ 500; deletion is confirmed in the UI.

### 7.3 Resolution order

```mermaid
flowchart TD
    A[Scoring requested] --> B{weightProfileId?}
    B -- yes --> C{Owned by user?}
    C -- no --> E[404]
    C -- yes --> G[Use its weights]
    B -- no --> F[User default]
    F --> G
    F -. lookup fails .-> I[Fallback: Balanced weights]
    I --> G
    G --> H[ECQS = Σ wᵢ·Cᵢ]
```

Changing the Workspace selector re-scores static results already on screen. A finished comparison is not re-run (it needs a new LLM call) and keeps its profile until **Compare** runs again.

### 7.4 Why re-weighting is cheap

Component scores $C_i$ do not depend on the weights. `POST /evaluations` with another `weightProfileId` only recomputes $\sum w_i C_i$ from the stored `Metric` rows, and the weights used are stored on the `Evaluation`.

### 7.5 Sensitivity

A profile change shifts a score by $\sum (w_i' - w_i)\,C_i$. In §6.5, Balanced → Security-Critical moves ECQS from 78.23 to 82.08 because security and architecture are the strongest components. **Rankings can reverse between profiles**, so compare scores only under one profile (Comparison enforces this, §9). To choose weights, derive them from stakeholder pairwise judgements (AHP; Saaty 1990); a weight of 0 removes a component.

---

## 8. Refactor feature

### 8.1 Workspace refactor

`POST /workspace/refactor` `{code, language, filename}`:

1. Code is truncated to **6,000 characters** (`MAX_AI_SNIPPET_CHARS`) to fit the provider's token budget.
2. One structured-output call returns up to **10** suggestions, most severe first: `{issue, severity (LOW|MEDIUM|HIGH), explanation, before, after}`, with `before` quoted **verbatim**. An empty list means no issues.
3. The result is saved as a `refactor` run (HTTP 201, `runId`).

The UI shows paged cards with before/after, severity, Copy, split view and PDF export.

### 8.2 Applying a suggestion

**Resolve in Editor** inserts a merge conflict (`utils/merge-markers.ts`):

```
<<<<<<< ORIGINAL
…the user's code…
=======
…the AI's replacement…
>>>>>>> AI REFACTOR
```

- `before` is located by exact match, then by whitespace-tolerant line match (LLMs often dedent). ORIGINAL always shows the user's real lines.
- Not found → *"Could not locate the exact snippet…"*; the code is not changed.
- **Accept Refactor** / **Keep Original** resolve the block, with a per-side undo/redo stack. Dismissing a card never touches code.

### 8.3 Safeguards

| Risk | Mitigation |
|---|---|
| Invented code | Verbatim-quote rule; apply refused if `before` is not found |
| Silent destructive edit | Reviewable conflict block; undo |
| Oversize input | 6,000-character truncation |
| Provider outage / rate limit | Error toast and terminal; no partial change |
| Invalid output | Zod schema; max 10 suggestions |

### 8.4 Academic context

Refactoring changes structure without changing behaviour (Opdyke 1992; Fowler 2018; survey: Mens & Tourwé 2004). ECQS automates identifying and proposing; behaviour preservation is left to the reviewer. **Suggestions are not tested**, and LLM output can be fluent but wrong (Ji et al. 2023), so application is human-gated.

---

## 9. Comparison feature

`POST /workspace/compare` takes `sourceA`, `sourceB` and an optional `weightProfileId`, and runs three computations in parallel:

```mermaid
flowchart LR
    A[Source A] --> LLM[LLM comparison<br/>winner · summary · differences]
    B[Source B] --> LLM
    A --> SA[Static analysis A]
    B --> SB[Static analysis B]
    W[Weight profile] --> SA
    W --> SB
    LLM --> R[Response]
    SA --> R
    SB --> R
    R --> UI[Winner · radar overlay · per-component table · report links]
```

Three history rows are written: two `static` runs and one `compare` run.

### 9.1 Properties

- One profile is applied to both sides, so scores are directly comparable.
- Each side keeps its own language; mixed languages are allowed.
- Identical sources give identical ECQS scores and normally an LLM *tie*.
- Compare is disabled, with a reason, unless both sources are non-empty and within limits.
- Opening a saved comparison restores both sources, their pinned languages and the result.

### 9.2 Reading the result

| Instrument | Nature | Reproducible |
|---|---|---|
| ECQS per side and component | Deterministic signals | Yes |
| Winner, summary, differences | LLM judgement | No |

They can disagree (the LLM may favour better-formatted code the signals score equally). Treat the ECQS delta as the quantitative result and the LLM text as commentary.

### 9.3 Known limits

- **Position bias.** LLM judges can favour an answer position (Zheng et al. 2023). The platform queries A then B once, without a swapped pass (mitigation in §14.4).
- **Truncation.** The LLM sees 6,000 characters per source; ECQS uses the full code.

---

## 10. History and dashboard analytics

### 10.1 Run lifecycle

```mermaid
stateDiagram-v2
    [*] --> Live: analysis saved
    Live --> Deleted: DELETE /workspace-history/:id (soft)
    Deleted --> Live: POST /:id/restore
    Deleted --> [*]: DELETE /:id/permanent
```

- **Paged list:** `GET /workspace-history/page?kind=&deleted=&page=&pageSize=` → `{items, total, page, pageSize, totalPages}`. `pageSize` ∈ {10, 25 (default), 50, 100}; page and total are read in one transaction.
- **UI:** numbered pages, rows-per-page selector, "Showing 26–50 of 137 runs", `page/size/kind/deleted` in the URL, a stale `?page=99` goes to the last page, deleting a page's last row steps back, type filter shows counts.
- **Plain list** (compatibility): `GET /workspace-history?limit=&offset=`; array, ≤ 100.
- Lists read only ids, kinds, filenames and dates; `GET /workspace-history/:id` returns the full run.
- `/analytics` is registered before `/:id`; every route filters by `userId` (foreign runs → 404).

### 10.2 Dashboard analytics

From the user's latest 2,000 live `static` runs (`getWorkspaceAnalytics`), with $s_i$ the `result.ecqs.score` of the $i$-th scored run in time order:

$$\text{avgScore} = \frac{1}{n}\sum_{i=1}^{n} s_i,\quad \text{best} = \max s_i,\quad \text{latest} = s_n,\quad \text{previous} = s_{n-1}$$

- `bestRunId`, `latestRunId`, `previousRunId` identify the runs behind those values (ties for best go to the most recent); the Best and Latest cards link to **View result** and **Open source**.
- The trend chart plots the last $N$ scored runs; "last 14 days" and "by type" count live runs only.
- The dashboard refreshes every 30 s while visible, on focus and on demand, with a retry banner if the first load fails.

---

## 11. Frontend architecture

### 11.1 Structure

```
frontend/app
├── pages/        dashboard, login, register, docs[/repo-analysis], workspace/compare, workspace/history[/id],
│                 settings/weight-profiles, admin/*, and the flag-gated projects, submissions/new, analyses/[id]/*
├── layouts/app.vue   top bar, off-canvas sidebar (below lg), toaster
├── components/   CodeEditorPanel, StaticAnalysisReport, CapabilityRadarChart, CompareRadarChart,
│                 AppPagination, ListCount, AppSelect/Modal/Toaster, ConfirmDialog, ErrorTerminal …
├── composables/  useApi, useToast, useSourceUpload, usePdfExport, useTheme …
├── stores/       auth (cookie), workspace (sessionStorage), feature-flags
├── middleware/   auth, guest, repo-analysis-enabled
└── utils/        api-error, validation, detect-language, merge-markers, pagination, weights, docs-markdown
```

### 11.1a The documentation pages

Two pages render Markdown from `docs/` through `components/DocsViewer.vue` (markdown-it + KaTeX, `utils/docs-markdown.ts`), for signed-in users:

| Route | Source | Content |
|---|---|---|
| `/docs` | `TECHNICAL_DOCUMENTATION.md` | The platform, ECQS methodology and Workspace flow |
| `/docs/repo-analysis` | `repo-analysis.md` | Repo Analysis, which is feature-flagged and not in this release |

- **Navigation:** sticky "On this page" index, full-text search (`/`), heading links, links between the two pages.
- **Copy:** each formula has a **Copy LaTeX** button (inline formulas copy on click); each diagram has **Source** (Mermaid) and **SVG** buttons.
- **Export PDF:** the header button captures each chapter in turn (light theme, diagrams redrawn with the light palette) into one A4 PDF with page numbers; it takes about two minutes for the full document. Print styles also work with the browser's print dialog.
- Diagrams are Mermaid, drawn on demand (click to enlarge, redrawn on theme change). Raw HTML in the source is disabled, and editing the Markdown updates the page.

### 11.2 Authentication and routing

- Session `{user, token}` lives in the `ecqs.auth` cookie (1 h, `SameSite=Lax`) so SSR middleware can redirect to `/login?redirect=<path>`.
- `safeRedirect` allows in-app paths only (no `//host` or absolute URLs).
- A 401 clears the session and returns to login with a "session expired" notice.
- `guest` middleware keeps signed-in users off `/login` and `/register`.

### 11.3 Loading, empty and error states

| Situation | Behaviour |
|---|---|
| Action running | Spinner, disabled button, `aria-busy`, status banner |
| Result ready | Success toast, scroll to result |
| Initial load | Skeleton placeholders |
| Empty data | Explicit empty state; zeros or "—", never `NaN` |
| Not found | `PageNotFound` with a way back |
| Failure | Toast + error terminal with a readable message; Retry if idempotent |
| Disabled action | `title` and visible hint stating why |
| Stale result | Cleared on code change (§4.3) |
| List size | Every listing shows a count ("31 runs", "Showing 10 of 31 runs", "12 findings") |

### 11.4 Error-message pipeline

`friendlyApiMessage(err)` in `utils/api-error.ts`, first match wins:

1. Network failure → *"Can't reach the server. Check your connection and try again."*
2. The API's own `error` sentence.
3. Legacy field-level Zod messages.
4. Per-status default (401 session, 403 permission, 404, 413, 429, 5xx).

Sign-in maps 400/401 to *"Invalid email or password."* so it never reveals which field was wrong.

### 11.5 Responsive behaviour

The breakpoint is **`lg` (1024 px)**.

| | Below `lg` (phone, tablet) | `lg` and up |
|---|---|---|
| Navigation | Off-canvas drawer from a header button; closes on navigation | Fixed sidebar |
| Editors | Stacked | Side by side |
| Action bar | In-flow | Pinned to bottom |
| Results drawer | Full width | Resizable |
| Toasts | Near bottom edge | Above the action bar |

- No horizontal page scroll from 360 px; wide content scrolls in its own container.
- Tables become cards on phones (history, weight profiles) and keep columns on tablets.
- Row actions are visible on touch; hover-only reveal applies from `lg`.
- The drawer resize handle uses pointer events (mouse, touch, pen); card buttons are ≥ 40 px.
- Heights use `dvh` to follow mobile browser chrome and keyboards.

---

## 12. Security design

| Concern | Control | Where |
|---|---|---|
| Passwords | bcrypt (10 rounds); ≥ 8 chars with upper, lower and special | `auth.service.ts` |
| Sessions | HS256 JWT, 1 h, `JWT_SECRET` required | `auth.middleware.ts` |
| Enumeration | Same error for unknown email and wrong password | `auth.service.ts` |
| Email | Trimmed, lower-cased, case-insensitive lookup; duplicate → 409 (unique index) | `auth.*` |
| Authorisation | Per-user scoping; foreign ids → 404 | all routers |
| SSRF | `http(s)` only; resolved IPs checked against loopback, RFC 1918, link-local/metadata, unique-local; 10 s; 300,000 chars; redirects followed manually (≤ 5) with every hop re-checked | `net/safe-fetch.ts` |
| Upload abuse | 200 KB / 10 MB, text-only, ZIP listed without decompression, ≤ 1,000 entries, path normalisation, 20/min/user, per-user S3 prefix | `workspace/upload/*` |
| Code execution | Network-less container, memory/CPU/PID caps, timeout + hang guard, output cap | `docker-sandbox.ts` |
| Input size | 200,000 chars per source; 1 MB body | `workspace.types.ts`, `app.ts` |
| Headers / CORS | `helmet` defaults; CORS open (restrict for production) | `app.ts` |
| Error disclosure | Generic 500; stack traces in logs only | `app.ts` |

**Before production:**

- Pin the resolved IP when fetching (DNS-rebinding gap between check and connect).
- Restrict CORS origins and rate-limit auth and analysis endpoints.
- Move the JWT to an `HttpOnly` cookie or add refresh/revocation.
- Expire `workspace-uploads/` with an S3 lifecycle rule (the app never deletes uploads).

---

## 13. Testing and quality assurance

- **Backend (Vitest + Supertest):** 45 files, 490 tests: routes, scoring maths, extractors, API-hazard rules, sampling determinism, SSRF, uploads, auth, history paging and analytics. Run `npm test --workspace=backend`.
- **Static checks:** `tsc --noEmit` (backend), ESLint and `vue-tsc` (frontend); one pre-existing `nuxt.config.ts` typing error.
- **Frontend:** no unit-test runner; covered by the manual register ([`TEST_CASES.md`](TEST_CASES.md), 24 sections) and an in-browser pass of `ECQS_Test_Cases.docx` plus direct API calls.
- **Not executed:** repo-analysis result pages (feature flag off).
- **Suggested additions:** frontend Vitest for `detect-language`, `merge-markers`, `validation`, `api-error`, `pagination`; and a property test that ECQS ∈ [0,100] and is monotone. (The contract test tying the normalisation formulas to a version bump now exists as the method registry lock in `method-registry.test.ts`.)

---

## 14. Validity, limitations and future work

### 14.1 What the score is

ECQS is a **transparent, heuristic composite of static proxies**: good for relative comparison, trends and explaining what pulls a score down. It is **not** a validated predictor of defects, effort or value.

- No study here relates ECQS to external criteria (defects, change effort, incidents).
- Thresholds and weights are judgements; benchmark derivation is possible (Alves et al. 2010) but not done.
- `PS` is complexity only; `TS` is a ratio, not fault-detection power (Inozemtseva & Holmes 2014).

### 14.2 Implementation limitations

1. Workspace **AIS is always 100 and TS always 70** (§6.3).
2. **Saturation:** complexity ≤ 10, function length ≤ 25, coupling ≤ 8 and duplication ≈ 0 all score 100.
3. Python, Java, Go and C-family code get no ESLint findings; MS rests on duplication and length.
4. Duplication finds exact/renamed clones only.
5. OWASP and API-hazard scanners are syntactic: no taint or type resolution; hazard version data is hand-maintained.
6. Function length counts physical lines.
7. LLM outputs (comparison winner, refactor text) are non-deterministic, truncated and unvalidated.
8. Profiles are mutable and unversioned.

### 14.3 Threats to validity

| Type | Threat |
|---|---|
| Construct | A metric may not measure its attribute (documentation *presence* vs *usefulness*) |
| Internal | Saturation and the 70 default make unlike code score alike |
| External | Thresholds not calibrated on users' languages or domains |
| Conclusion | Equal-weight means and linear penalties are untested |

### 14.4 Next steps

- Pass architecture counts into Workspace metrics; replace the constant 70 with a missing-data model (drop and renormalise).
- Calibrate thresholds on a benchmark corpus (Alves et al. 2010) and replace TDRI constants with measured data.
- Validate ECQS against defect and effort data from open-source projects.
- Compare LLM verdicts in both orders and report *tie* on disagreement.
- Add Type-3 clone detection, cognitive complexity and taint analysis.
- Version weight profiles.

---

## 15. References

† = details checked against DBLP, the publisher or author pages. Other entries are standard references; verify DOIs before formal use.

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

---

## 16. Appendices

### 16.1 API reference (principal endpoints)

All endpoints are under `/api`; **Auth** = bearer JWT.

| Method & path | Auth | Purpose |
|---|---|---|
| `GET /health` · `GET /config` | – | Liveness · feature flags |
| `POST /auth/register` · `/auth/login` | – | Create account / sign in → `{user, token}` |
| `GET /workspace/supported-languages` | ✔ | Languages per capability |
| `POST /workspace/static-analysis` | ✔ | ECQS report for one source |
| `POST /workspace/dynamic-analysis` | ✔ | Sandboxed execution |
| `POST /workspace/refactor` | ✔ | LLM suggestions (≤ 10) |
| `POST /workspace/compare` | ✔ | Pairwise comparison |
| `POST /workspace/fetch-source` | ✔ | Safe URL fetch |
| `POST /workspace/uploads` · `/uploads/read` | ✔ | File/ZIP upload · open ZIP entries |
| `GET /workspace-history/page` | ✔ | Paged list with `total` |
| `GET /workspace-history` · `/analytics` · `/:id` | ✔ | Plain list · dashboard aggregates · one run |
| `DELETE /workspace-history/:id` · `POST /:id/restore` · `DELETE /:id/permanent` | ✔ | Soft delete · restore · purge |
| `GET/POST /weight-profiles` · `PATCH/DELETE /:id` · `PUT /:id/default` | ✔ | Manage own profiles |
| Submissions, analyses, evaluations, reports | ✔ | Repo Analysis; see [Repo Analysis](/docs/repo-analysis) |

### 16.2 Limits at a glance

| Item | Limit |
|---|---|
| Source per editor | 200,000 characters |
| Upload | file 200 KB; ZIP 10 MB, ≤ 1,000 entries, ≤ 4 paths per read |
| URL fetch | 300,000 characters, 10 s |
| Uploads | 20 / min / user |
| JSON body | 1 MB |
| LLM input per source | 6,000 characters |
| Refactor suggestions | ≤ 10 |
| Snippet sandbox | 30 s, 512 MB, no network, 10,000 output chars |
| Repo Analysis limits | See [Repo Analysis](/docs/repo-analysis) |
| Session | 1 hour |
| History page size | 10 / 25 (default) / 50 / 100 |

### 16.3 Glossary

| Term | Meaning |
|---|---|
| ECQS | Enterprise Code Quality Score (0–100) |
| MS · AIS · SS · TS · DS · PS | Maintainability, Architectural Integrity, Security, Testing, Documentation, Performance |
| Signal / metric | Raw measurement (`Metric` row) |
| Profile | Named weight vector |
| WSM / MCDA | Weighted sum model / multi-criteria decision analysis |
| Soft delete | `deletedAt` set; hidden but restorable until purged |

### 16.3a The Trace (Workspace)

Every Workspace run (static, dynamic, refactor, compare) builds a **Trace** when it completes: one terminal-style log that proves how the result was made. A Report | Trace switch in the run bar chooses between the instant report (default) and the Trace. Both read the same run, so switching never re-runs an analysis.

| Piece | Where |
|---|---|
| Trace document and node shape | `modules/traceability/workspace-trace.types.ts` |
| Builders (static, dynamic, refactor, compare) | `modules/traceability/trace-builder.ts` |
| Rule definitions (id, statement, formula, path) | `modules/traceability/rulebook.ts` |
| Hash chain (one event per check) | `modules/traceability/trace-chain.ts` |
| Verify (v-01 to v-07) | `modules/traceability/trace-verify.ts` |
| Read, verify, export proof | `modules/traceability/trace.service.ts`; routes under `/api/workspace-history/:id/trace` |
| Per-instance evidence (functions, literals, windows) | `infrastructure/signals/trace-evidence.ts` |
| UI | `ModeSwitch`, `TraceTerminal`, `TraceLine`, `TraceRulebook`, `TraceSpinner`, `TraceProgressBar`; `useTrace`, `useTraceMode` |
| Verification page (`/workspace/verify/:id`) | `frontend/app/pages/workspace/verify/[id].vue`: the rulebook table (filter, search, stored definitions), a live re-check of the 7 verify checks, and the proof export. Linked from the run page as "Verify trace". Shortcuts: `b` search, `v` re-verify, `x` export |

How it stays honest:

- **One engine.** The log is built from the run's own derivation, evidence and result. It never recomputes a score, and `trace-evidence.test.ts` proves that each aggregate recomputed from the evidence equals the real extractor's value.
- **Not measured is a failure.** A detector with no rules for the language, a failed OSV lookup, and a component that fell back to a constant each show a ✗ where they began. Signals that depend on one are marked, not counted again.
- **Nothing sensitive.** String literals are reduced to line, length and entropy, no source text is stored, and v-07 scans the trace for secret patterns.
- **Stored with the run.** `WorkspaceRun.trace` holds the document, so history shows the rules as they were. Runs saved before tracing have none and show "created before tracing". A trace is never rebuilt from a stored result.
- **Verify and export.** Verify re-checks the chain and recomputes the total and every normalised signal from stored inputs. Export is refused (409) when the run was not saved or integrity fails, and the proof file holds hashes, not source.
- **Facts come from the code.** Sandbox limits, the AI truncation limit and the model name are read from `SNIPPET_SANDBOX_LIMITS`, `MAX_AI_SNIPPET_CHARS` and `llmModelName`, so the limits on record are the limits enforced.

Not yet built: live streaming of per-check events (the trace appears when the run completes), per-check durations, and `evaluated` counts for the OWASP and API-hazard rules, whose detectors do not report how many candidates they examined (those rules show `fired` only).

### 16.4 Where to change what

| To change… | Edit |
|---|---|
| A normalisation threshold or slope | `modules/scoring/signal-definitions.ts`, **bump the method's version** in `method-registry.ts`, regenerate `method-registry.lock.json` (`UPDATE_METHOD_REGISTRY_LOCK=1 npx vitest run src/modules/scoring/method-registry.test.ts`), **and bump `METRIC_VERSION`** |
| ECQS formula, AIS penalties | `modules/scoring/scoring.service.ts` |
| Seeded profiles (new users only) | `SEED_PROFILES` in `modules/weight-profiles/weight-profiles.service.ts` |
| ESLint rules | `infrastructure/static-analysis/eslint-analyzer.ts` |
| OWASP / secret detectors | `infrastructure/security/owasp-patterns.ts`, `infrastructure/signals/security-signals.ts` |
| API-hazard rules | `infrastructure/security/api-hazard-rules.ts` (bump `METRIC_VERSION` if scoring changes) |
| LLM prompts and schemas | `infrastructure/ai/code-review-chain.ts` |
| Upload / ZIP limits | `modules/workspace/upload/zip-extract.ts` and `frontend/app/composables/useSourceUpload.ts` |
| Language detection | `frontend/app/utils/detect-language.ts` |
| Which ISO/IEC 25010 sub-characteristic a signal or dimension is mapped to | `modules/scoring/quality-model/signal-map.ts` (the model's own structure: `iso25010-model.ts`). Not part of the method hash, so it needs no version bump |
| A Trace rule, line or check | `modules/traceability/trace-builder.ts` and `rulebook.ts`; the evidence behind a signal is in `infrastructure/signals/trace-evidence.ts` |
