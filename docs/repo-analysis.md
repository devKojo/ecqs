# Repo Analysis: Technical Documentation

| | |
|---|---|
| **Status** | Feature-flagged (`REPO_ANALYSIS_ENABLED`); **not part of the current release** |
| **Document version** | 1.1 · 2026-10-19 |
| **Scope** | Everything specific to analysing a whole Git repository: pipeline, sampling, repo-only signals, scoring inputs, companion indices, cost, API and limits |
| **See also** | [Technical Documentation](/docs) for the platform, the ECQS formulas and the Workspace flow |

> Repo Analysis shares the scoring engine, weighting profiles and sandbox with the Workspace; those are documented in the [main documentation](/docs). This page covers only what differs.

---

## Table of contents

1. [Overview](#1-overview)
2. [Pipeline](#2-pipeline)
3. [Data model](#3-data-model)
4. [Sampling](#4-sampling)
5. [Repo-only signals](#5-repo-only-signals)
6. [Scoring inputs and companion indices](#6-scoring-inputs-and-companion-indices)
7. [AI review and refactor](#7-ai-review-and-refactor)
8. [API, limits and configuration](#8-api-limits-and-configuration)
9. [Limitations and next steps](#9-limitations-and-next-steps)

---

## 1. Overview

| | Workspace | Repo Analysis |
|---|---|---|
| Input | Pasted code, file, ZIP entry or URL (≤ 2 sources) | Git repository URL |
| Execution | Synchronous | Asynchronous: three chained BullMQ workers, then evaluation |
| Signals | Single-file | Sampled files across the repo, including coupling, cycles and tests |
| AI | Refactor and comparison text only | One review call that feeds the score (`aiQualityScore`, `aiAntiPatternCount`) |
| Persistence | `WorkspaceRun` | `Submission → Analysis → Metric → Evaluation → ECQSScore` |

The two flows are unrelated in the database. Because snippets have no tests, no import graph and no AI review, components `AIS` and `TS` are constants in the Workspace but real in Repo Analysis.

---

## 2. Pipeline

```mermaid
sequenceDiagram
    participant UI
    participant API
    participant SW as static worker (5)
    participant DW as dynamic worker (2)
    participant AW as ai worker (3)
    participant EV as evaluation
    UI->>API: POST /submissions {projectId, sourceUrl}
    API->>SW: create Submission + Analysis (QUEUED), enqueue
    SW->>SW: shallow clone → sample → signals → Metric rows
    SW->>DW: enqueue
    DW->>DW: run project tests → dynamicAnalysisSuccess
    DW->>AW: enqueue
    AW->>AW: hotspot-select 10–15 files → one LLM call
    AW->>AW: aiQualityScore, aiAntiPatternCount → ANALYSIS_COMPLETE
    UI->>API: POST /evaluations {analysisId, weightProfileId?}
    API->>EV: Metric rows → component scores → ECQS, MCI, TDRI, PRI
    EV->>API: ECQSScore + Evaluation (COMPLETED)
```

| Stage | Worker (`backend/src/workers`) | Does | Writes |
|---|---|---|---|
| Static | `static.worker.ts` (concurrency 5) | Clone (`git clone --depth 1` in a sandbox), sample, run all static signals | `AnalysisResult(static)`, `Metric` rows |
| Dynamic | `dynamic.worker.ts` (2) | Run the project's tests in a sandbox | `AnalysisResult(dynamic)`, `dynamicAnalysisSuccess` |
| AI | `ai.worker.ts` (3) | Select hotspots, one LLM review | `AnalysisResult(ai)`, `aiQualityScore`, `aiAntiPatternCount` |
| Evaluation | `evaluation.service.ts` | Score from stored metrics (separate, later call) | `Evaluation`, `ECQSScore` |

- Each stage is a separate job with 3 attempts and 5 s exponential back-off; the AI stage retries only on HTTP 429/5xx or network errors.
- `POST /submissions` returns at once with `QUEUED`; the UI reloads to see `ANALYSIS_COMPLETE`.
- Evaluation needs status `ANALYSIS_COMPLETE` or `COMPLETED` and never re-runs a worker or the LLM, so re-scoring under another weight profile is only a re-weighting.
- A cloned workspace is released when a job exhausts its retries, and by a reaper process.
- Every stage clones independently into a disposable container that is removed afterwards.

**Status flow:** `QUEUED → PROCESSING → ANALYSIS_COMPLETE → EVALUATING → COMPLETED` (or `FAILED`).

---

## 3. Data model

```mermaid
erDiagram
    User ||--o{ Project : "ownerId"
    Project ||--o{ Submission : projectId
    Submission ||--o{ Analysis : submissionId
    Analysis ||--o{ AnalysisResult : "static|dynamic|ai"
    Analysis ||--o{ Metric : "name,value"
    Analysis ||--o{ Evaluation : "weights snapshot"
    Analysis ||--o{ ECQSScore : "score, breakdown, MCI, TDRI, PRI"
    Analysis ||--o{ Report : s3Key
```

| Model | Purpose |
|---|---|
| `Project`, `Submission` | Ownership chain; a submission holds the `sourceUrl` |
| `Analysis` | One run: `status`, `repositoryCommit`, `coverage`, version stamps |
| `AnalysisResult` | Raw output per stage (`kind`: static, dynamic, ai) |
| `Metric` | `(analysisId, name, value)`; append-only scoring input |
| `Evaluation` / `ECQSScore` | Weights snapshot, `score`, `breakdown`, `mci`, `tdri`, `pri` |
| `Report` | Generated report stored in S3 |

All routes filter by owner; another user's resource is a 404.

---

## 4. Sampling

### 4.1 Static sample

`repo-sampler.ts`: **40 files** for repos of ≤ 200 files, otherwise $\min(60, \max(40, \text{round}(0.05 \times \text{files})))$.

- **Selection** is stratified: entry points, round-robin directory coverage, a hotspot pre-pass, then a pseudo-random fill.
- **Determinism:** the seed is $\text{SHA-256}(\text{commit} \,\|\, \text{":"} \,\|\, \text{samplingVersion})$ (first 32 bits) feeding **mulberry32**, with a Fisher–Yates shuffle (Durstenfeld 1964) and never `Math.random`. The same commit and version always give the same sample.
- **Files:** a fixed extension allowlist (`.ts .tsx .js .jsx .py .java .go .c .h .cpp .cc .cxx .hpp .hxx .cs`) plus manifests (`package.json`, `requirements.txt`, `pom.xml`, `go.mod`, `*.csproj`) for the CVE check.
- **Excluded:** `node_modules/`, `.git/`, `*.test.*`, `*.spec.*`.
- **Caps:** 20 KB per file (`DEFAULT_PER_FILE_BYTE_CAP`).

### 4.2 Hotspot selection for the AI review

Each metric is min–max normalised over the sample, $\hat x = (x - x_{\min})/(x_{\max} - x_{\min})$ (0 if the range is 0), then:

$$\text{hotspot}(f) = 0.25\,\hat{c} + 0.25\,\hat{s} + 0.15\,\hat{k} + 0.15\,\hat{d} + 0.10\,\hat{\ell} + 0.10\,\hat{a}$$

| Term | Signal |
|---|---|
| $\hat c$ | Complexity |
| $\hat s$ | Security findings (OWASP, secrets and deprecated/insecure APIs) |
| $\hat k$ | Coupling |
| $\hat d$ | Duplication |
| $\hat\ell$ | Function length |
| $\hat a$ | Architecture (currently the same value as coupling) |

The top $\min(15, \max(10, \text{round}(0.3\,n)))$ files go to the LLM, capped at **100 KB total and 8 KB per file** (`ai.worker.ts`).

### 4.3 Dynamic analysis

- Runs `npm test --if-present` for Node projects with a `package.json`; any other project type stops with `UNSUPPORTED_PROJECT_TYPE`.
- Limits: 120 s (`SANDBOX_TIMEOUT_SECONDS`), 512 MB, 128 PIDs, 1 vCPU. The network stays on (clone and `npm install` need it) but the container is otherwise isolated.
- Score input: `dynamicAnalysisSuccess` = 100 (tests pass) or 0 (fail); nothing is recorded when the type is unsupported.

---

## 5. Repo-only signals

Shared signals (complexity, function length, duplication, documentation, security) are in the [main documentation §5.2](/docs#52-signal-extraction). These exist only here, or only affect the score here.

### 5.1 Architecture: `architecture-signals.ts`

An import graph over the sampled files; only JS/TS/Python relative imports resolve to edges (Java/Go imports are package paths, so they report zero coupling).

- `avgEfferentCoupling` $C_e$ = mean out-degree; `avgAfferentCoupling` $C_a$ = mean in-degree.
- `circularDependencyCount` = strongly connected components of size > 1 (Tarjan 1972).
- `godClassCandidates` = classes with LOC > 500 and > 20 methods (the specification's WMC > 120 is not computed).

### 5.2 Reliability proxies: `reliability-signals.ts`

- `errorHandlingCoveragePercent` = files with async calls **and** a try-block ÷ files with async calls (100 if none).
- `loggingCoveragePercent` = files with a log-like call ÷ files.

Both are file-level proxies and feed PRI only.

### 5.3 Testing

- `testToCodeRatio` = test LOC ÷ production LOC, with test files identified by path (`isTestFile`).
- `dynamicAnalysisSuccess` from §4.3.

---

## 6. Scoring inputs and companion indices

### 6.1 Signals by component

| Component | Repo-only inputs | Score formula (main doc §6.3) |
|---|---|---|
| MS | `avgAfferentCoupling`, `avgEfferentCoupling`, `aiQualityScore` | $\text{clamp}(100 - 10\max(0, v-8))$ for coupling; `aiQualityScore` as given |
| AIS | cycles, god classes, `aiAntiPatternCount` | $\text{clamp}(100 - 10\,\text{Circular} - 15\,\text{God} - 8\,\text{AIAntiPatterns})$ |
| TS | `testToCodeRatio`, `dynamicAnalysisSuccess` | $\text{clamp}(100\,v/0.5)$ and $\text{clamp}(v)$ |

### 6.2 Companion indices

Stored on `ECQSScore`.

**Maintainability Confidence Index**

$$MCI = 100\,\big(0.4\,MI_n + 0.3\,(1 - D) + 0.3\,L\big)$$

with $MI_n = \text{clamp}(MI)/100$, $D = \text{clamp}(\text{duplicationPercent})/100$, $L = \text{clamp}(100 - 5\,C_e)/100$, and

$$MI \approx 171 - 0.23\,\overline{CC} - 16.2\,\ln(\max(\overline{\text{LOC}_{fn}}, 1))$$

This is the Oman–Hagemeister index (Oman & Hagemeister 1992; Coleman et al. 1994) without the Halstead Volume term, using mean function length for size; $L$ replaces LCOM4 with a coupling proxy.

**Technical Debt Risk Index** (engineering hours; constants illustrative, SQALE-style, uncalibrated; Letouzey 2012):

$$TDRI = 2\,N_{CC>15} + 0.5\,\text{duplicationPercent} + 1.5\,(N_{OWASP} + N_{secrets} + N_{cycles} + N_{godClasses})$$

**Production Readiness Index** (missing coverage defaults to 100):

$$PRI = 0.35\,SS + 0.30\,TS + 0.20\,\text{ErrorHandlingCoverage} + 0.15\,\text{LoggingCoverage}$$

For the worked example in main doc §6.5: $MCI = 83.2$, $TDRI = 12$ h, $PRI = 74.1$.

---

## 7. AI review and refactor

### 7.1 One call per submission

`reviewCodeWithArchitecture()` in `infrastructure/ai/code-review-chain.ts`, called by `ai.worker.ts`, makes **one** structured-output call (Zod schema) to `openai/gpt-oss-120b` on Groq (`LLM_MODEL` overrides). It returns a quality review (`score`, `summary`, `strengths`, `concerns`) and a nested `architecture` assessment (anti-patterns such as god class or fat controller).

| Output | Becomes |
|---|---|
| `score` | `aiQualityScore` (MS input) |
| `architecture` anti-pattern count | `aiAntiPatternCount` (AIS penalty) |

These are the only LLM-derived numbers in the score and are **not reproducible** between runs.

### 7.2 Cost

- The prompt is the hotspot sample (≤ 100 KB), sent **once**. Reviewing and architecture assessment used to be two calls over the same sample; merging them roughly halved prompt tokens and round-trips.
- **Trade-off:** one call fails as a whole, so a non-retryable error now zeroes the whole AI stage rather than only the architecture half. Retryable errors still trigger a job retry.
- The Workspace sends one or two pasted files directly (truncated to 6,000 characters each), so its calls are cheaper only because the input is smaller.
- The AI stage exits early when static analysis found nothing sampleable (`NO_SAMPLEABLE_FILES`).

### 7.3 Repo-level refactor

`suggestRefactorsForConcerns` sends the hotspot sample and the full concern list in **one** call and returns `{file, concern, explanation, before, after}` per concern that can be tied to code, omitting the rest. Suggestions are proposals; the platform does not run tests against them (see main doc §8.5).

---

## 8. API, limits and configuration

| Method & path | Purpose |
|---|---|
| `POST /submissions` · `GET /submissions/:id` | Create a submission and its analysis (flag-gated) |
| `GET /analyses/:id` … | Status and detail |
| `POST /evaluations` · `GET /evaluations/:analysisId` | Compute / read ECQS for an analysis |
| `POST /reports/:analysisId` · `GET /reports/:analysisId` | Generate / fetch report (owner only) |

| Item | Limit |
|---|---|
| Static sample | 40–60 files, 20 KB each |
| AI sample | 10–15 hotspot files, ≤ 100 KB total, ≤ 8 KB each |
| Repo sandbox | 120 s, 512 MB, 128 PIDs, 1 vCPU |
| Worker concurrency | static 5 · dynamic 2 · ai 3 |
| Retries | 3 attempts, 5 s exponential back-off |

| Variable | Purpose |
|---|---|
| `REPO_ANALYSIS_ENABLED` | Enables the flow, its API and its UI (Projects, Submissions, Analyses) |
| `SANDBOX_TIMEOUT_SECONDS` (120) · `SANDBOX_MEMORY_MB` (512) | Sandbox limits |
| `LLM_API_KEY`, `LLM_MODEL` | LLM access |

---

## 9. Limitations and next steps

**Limitations**

- Coupling is 0 for Java/Go and covers only sampled files.
- Dynamic analysis supports Node projects only.
- The AI inputs are non-deterministic, truncated and unvalidated against ground truth.
- TDRI constants are illustrative; layer violations are always 0.
- Resubmitting the same repo and commit repeats the whole pipeline.

**Next steps**

- Skip the AI stage for an identical `sourceUrl` + commit.
- Configure prompt caching for the system prompt.
- Add dynamic runners for more project types.
- Calibrate thresholds and TDRI constants on a benchmark corpus (Alves et al. 2010).

---

## References

1. Tarjan, R. (1972). Depth-first search and linear graph algorithms. *SIAM Journal on Computing*, 1(2), 146–160. doi:10.1137/0201010
2. Oman, P., & Hagemeister, J. (1992). Metrics for assessing a software system's maintainability. *Proc. IEEE ICSM*, 337–344. doi:10.1109/ICSM.1992.242525
3. Coleman, D., Ash, D., Lowther, B., & Oman, P. (1994). Using metrics to evaluate software system maintainability. *IEEE Computer*, 27(8), 44–49.
4. Letouzey, J.-L. (2012). The SQALE method for evaluating technical debt. *Proc. 3rd International Workshop on Managing Technical Debt*. doi:10.1109/MTD.2012.6225997
5. Durstenfeld, R. (1964). Algorithm 235: Random permutation. *Communications of the ACM*, 7(7), 420.
6. Fisher, R. A., & Yates, F. (1938). *Statistical Tables for Biological, Agricultural and Medical Research*. Oliver & Boyd.
7. Alves, T. L., Ypma, C., & Visser, J. (2010). Deriving metric thresholds from benchmark data. *Proc. IEEE ICSM*, 1–10.
8. Chidamber, S. R., & Kemerer, C. F. (1994). A metrics suite for object oriented design. *IEEE Transactions on Software Engineering*, 20(6), 476–493. doi:10.1109/32.295895
9. Marinescu, R. (2004). Detection strategies: Metrics-based rules for detecting design flaws. *Proc. IEEE ICSM*.
