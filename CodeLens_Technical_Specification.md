# CodeLens Enterprise — Technical Specification

> **Document Type:** Technical Reference (Extracted from Product Specification v1.0)
> **Classification:** Confidential — Internal Engineering
> **Scope:** Service Architecture · Signal Extraction · Scoring Engine · Benchmark Repository · Database Schema

---

## Table of Contents

1. [Service Architecture Overview](#1-service-architecture-overview)
2. [Ingestion Service](#2-ingestion-service)
3. [Parse & Extract — Static Analysis](#3-parse--extract--static-analysis)
4. [Benchmark Service](#4-benchmark-service)
5. [Evaluation Service](#5-evaluation-service)
6. [Scoring Service](#6-scoring-service)
7. [AI Reasoning Service](#7-ai-reasoning-service)
8. [Reporting Service](#8-reporting-service)
9. [Signal Extraction Engine — Full Specification](#9-signal-extraction-engine--full-specification)
   - 9.1 [Complexity Signals](#91-complexity-signals)
   - 9.2 [Maintainability Signals](#92-maintainability-signals)
   - 9.3 [Architecture Signals](#93-architecture-signals)
   - 9.4 [Security Signals](#94-security-signals)
   - 9.5 [Testing Signals](#95-testing-signals)
   - 9.6 [Documentation Signals](#96-documentation-signals)
10. [Scoring Engine — Full Specification](#10-scoring-engine--full-specification)
    - 10.1 [ECQS Formula](#101-ecqs-formula)
    - 10.2 [Component Weights & Justifications](#102-component-weights--justifications)
    - 10.3 [Configurable Weight Profiles](#103-configurable-weight-profiles)
    - 10.4 [Additional Research Metrics](#104-additional-research-metrics)
11. [Benchmark Knowledge Repository](#11-benchmark-knowledge-repository)
    - 11.1 [Data Sources](#111-data-sources)
    - 11.2 [Benchmark Categories](#112-benchmark-categories)
12. [Database Schema](#12-database-schema)

---

## 1. Service Architecture Overview

The platform is structured into eight independently deployable microservices following domain-driven design principles. Each service owns its data store and communicates via async message queues (RabbitMQ / AWS SQS) or synchronous REST where latency demands it.

| Service | Responsibility | Technology | Data Store |
|---|---|---|---|
| **API Gateway** | Auth, rate-limiting, routing, API versioning | Kong / AWS API Gateway | Redis (sessions) |
| **Ingestion Service** | Source acquisition: GitHub, GitLab, ZIP, PR webhooks | Node.js + Express | S3 (raw code) |
| **Parse & Extract** | Multi-language AST parsing and signal extraction | Python + Tree-sitter | PostgreSQL (signals) |
| **Benchmark Service** | Benchmark CRUD, threshold management, industry profiles | Node.js | PostgreSQL (benchmarks) |
| **Evaluation Service** | Signal vs benchmark comparison, rule engine | Python | PostgreSQL (evals) |
| **Scoring Service** | ECQS composite calculation, score history, trend data | Python | PostgreSQL + TimescaleDB |
| **AI Reasoning** | LLM semantic analysis, comparative recs, refactoring plans | Python + LangChain | Pinecone (vectors) |
| **Reporting Service** | Dashboard API, PDF export, notification dispatch | Node.js | PostgreSQL (reports) |

---

## 2. Ingestion Service

### Purpose
Acquire source code from multiple enterprise sources and stage it for analysis.

### Technology Stack
- **Runtime:** Node.js 20 LTS + Express 5
- **GitHub Integration:** Octokit SDK
- **Storage:** AWS S3 / MinIO (self-hosted)
- **Queue:** RabbitMQ / AWS SQS

### Supported Input Sources

| Source Type | Mechanism | Details |
|---|---|---|
| **GitHub Repository** | GitHub App webhook + Octokit | Full repo clone or branch-scoped fetch via GitHub API |
| **GitHub Pull Request** | PR event webhook | Fetches only changed files within the PR diff |
| **GitLab Repository** | GitLab webhook + REST API | Repository clone or MR-scoped file fetch |
| **GitLab Merge Request** | MR event webhook | Changed files only; triggers automatic quality gate |
| **ZIP Upload** | Multipart HTTP upload | Uploaded via REST API, extracted server-side |
| **Direct API Submission** | POST `/api/v1/analyses` | URL reference or base64-encoded archive |

### Ingestion Flow

```
Source (GitHub / GitLab / ZIP)
        │
        ▼
Validate & Authenticate
        │
        ▼
Fetch / Extract Source Files
        │
        ▼
SHA-256 Content Hash (deduplication)
        │
        ▼
Store Raw Code → S3 Bucket (per-org prefix, KMS encrypted)
        │
        ▼
Enqueue Analysis Job → RabbitMQ / SQS
```

### S3 Storage Structure

```
s3://codelens-code/
  └── {org_id}/
        └── {repo_id}/
              └── {analysis_id}/
                    ├── raw/          ← original uploaded files
                    ├── extracted/    ← unzipped / normalised tree
                    └── metadata.json ← language detection, file manifest
```

### Security Considerations
- All uploaded code scanned for malware via ClamAV before storage
- Per-organisation S3 prefixes with AWS KMS encryption keys
- Raw code never forwarded to AI providers — AST context only
- Data Processing Agreements (DPAs) required with all third-party providers

---

## 3. Parse & Extract — Static Analysis

### Purpose
Convert raw source code into structured quality signals via multi-language Abstract Syntax Tree (AST) parsing.

### Technology Stack
- **Runtime:** Python 3.12
- **Parser:** Tree-sitter 0.21 (unified multi-language API)
- **Supported Languages (initial):** JavaScript, TypeScript, Python, Java, Go
- **Language Detection:** File extension + content heuristics
- **Output Store:** PostgreSQL (`signal_results` table)

### Why Tree-sitter
Tree-sitter provides a single, consistent API across 40+ programming languages. Rather than maintaining separate parsers for each language (Babel for JS, `javac` for Java, `go/ast` for Go), Tree-sitter grammars are loaded at runtime per detected language, and the same extraction logic traverses every AST uniformly. This is the architectural decision that makes multi-language parity feasible.

### Extraction Flow

```
Raw Source Files (from S3)
        │
        ▼
Language Detection
(extension + content heuristics)
        │
        ▼
Load Tree-sitter Grammar
(per detected language)
        │
        ▼
Parse → AST Construction
        │
        ▼
Run 40+ Signal Extractors (parallel)
        │
        ├── Complexity Extractors
        ├── Maintainability Extractors
        ├── Architecture Extractors
        ├── Security Pattern Matchers
        ├── Testing Analysers
        └── Documentation Scanners
        │
        ▼
Persist Signal Results → PostgreSQL
(atomic write per analysis_id)
```

### Signal Extractor Types

| Extractor Category | Method | Output |
|---|---|---|
| **Cyclomatic Complexity** | Control flow graph walk (E − N + 2P) | Integer per function |
| **Cognitive Complexity** | Weighted nesting penalty traversal | Integer per function |
| **Nesting Depth** | Recursive AST depth counter | Integer per function |
| **Code Duplication** | Token-sequence matching (Type-1 to Type-3 clones) | Duplication % |
| **Coupling (Ca / Ce)** | Module dependency graph construction | Integer per module |
| **LCOM4** | Class method graph connected-component analysis | Integer per class |
| **Layer Violations** | Import path vs declared architecture layer map | Violation list |
| **Circular Dependencies** | Tarjan's SCC algorithm on dependency graph | SCC list |
| **OWASP Patterns** | AST sink/source pattern matching | Violation list with CWE IDs |
| **Secrets Detection** | Shannon entropy analysis + credential regex | Finding list |
| **Test-to-Code Ratio** | File classification + LOC counting | Ratio (float) |
| **API Doc Coverage** | AST export node + comment node pairing | Coverage % |

> **Full signal definitions, formulas, and benchmark thresholds are specified in [Section 9](#9-signal-extraction-engine--full-specification).**

---

## 4. Benchmark Service

### Purpose
Manage the enterprise benchmark knowledge base: CRUD operations on benchmark profiles, threshold configuration, and industry-specific profile management.

### Technology Stack
- **Runtime:** Node.js
- **Database:** PostgreSQL (`benchmark_profiles`, `benchmark_values`, `scoring_rules`, `weight_profiles`)

### Core Responsibilities

#### Benchmark CRUD
Full create, read, update, and delete operations on benchmark profiles. A benchmark profile is the combination of:

```
language × framework × industry × architecture_style × version
```

For example: `TypeScript × NestJS × Fintech × Clean Architecture × v1.2`

Each profile stores percentile distributions (P25, P50, P75, P90) for every quality signal, derived from the benchmark corpus.

#### Threshold Management
For each signal within a benchmark profile, the service manages:

| Threshold Type | Description |
|---|---|
| **P50 (Median)** | The target value — what a typical well-maintained enterprise codebase achieves |
| **Warning Threshold** | Value at which the signal begins indicating elevated risk |
| **Critical Threshold** | Value at which the signal indicates high risk requiring immediate attention |
| **Penalty Weight** | Points deducted from the relevant score component per violation unit |

Thresholds are configurable per profile and can be overridden at the organisation level. Changes to thresholds are versioned — historical analyses are not retroactively re-scored.

#### Industry Profile Management
The service maintains named industry profiles with pre-configured benchmark sets:

| Industry Profile | Key Characteristics |
|---|---|
| **Fintech** | High security thresholds, strict dependency vulnerability policy, low secrets exposure tolerance |
| **Healthcare** | HIPAA-aligned security posture, strong documentation requirements |
| **E-Commerce** | Performance signal emphasis, high availability architectural patterns |
| **Enterprise SaaS** | Balanced defaults — used when no industry is specified |
| **Government** | Maximum security thresholds, full audit trail requirements |

#### Fallback Hierarchy
When no exact profile match exists for a repository's language/framework/industry combination:

```
Exact Profile Match
        │ (not found)
        ▼
Language + Industry Match (any framework)
        │ (not found)
        ▼
Language Match (any industry, any framework)
        │ (not found)
        ▼
Global Default Profile
```

---

## 5. Evaluation Service

### Purpose
Compare extracted signal values against benchmark standards and apply the rule engine to classify each signal as Compliant, Warning, or Violation.

### Technology Stack
- **Runtime:** Python
- **Rule Models:** Pydantic (type-safe rule definitions)
- **Database:** PostgreSQL (`signal_results`, `evaluations`)

### Signal vs Benchmark Comparison

For each extracted signal value, the Evaluation Service:

1. **Fetches the applicable benchmark profile** from the Benchmark Service (using the fallback hierarchy defined in Section 4)
2. **Retrieves the P50, warning threshold, and critical threshold** for that signal in that profile
3. **Computes the deviation:** `deviation = (signal_value − benchmark_p50) / benchmark_p50 × 100`
4. **Classifies the result:**

| Classification | Condition | Severity Score |
|---|---|---|
| **Compliant** | Signal value within acceptable range of P50 | 0 |
| **Warning** | Signal value exceeds warning threshold | 1–5 (weighted by signal category) |
| **Violation** | Signal value exceeds critical threshold | 6–10 (weighted by signal category) |

### Rule Engine

The rule engine applies the `scoring_rules` table definitions to produce a structured evaluation result for each signal. Rules are evaluated in priority order:

```
Signal Value Received
        │
        ▼
Load Scoring Rules for signal_id
(ordered by threshold ASC)
        │
        ▼
Evaluate Each Rule
(threshold_value, severity, penalty, remediation_hint)
        │
        ▼
First Matching Rule Wins
        │
        ▼
Write Evaluation Result
(classification, severity, deviation, penalty, hint)
        │
        ▼
Pass Results → Scoring Service
```

### Enterprise Pattern Recognition

Beyond individual signal thresholds, the Evaluation Service also applies composite pattern rules to detect architectural anti-patterns that require multiple signals in combination:

| Anti-Pattern | Detection Criteria |
|---|---|
| **God Class** | WMC > 120 AND LOC > 500 AND method_count > 20 (all three required) |
| **Fat Controller** | High Ca + high function count + HTTP handler pattern detected |
| **Anemic Domain Model** | Low WMC on domain classes + high service layer coupling |
| **Service Sprawl** | High efferent coupling across service layer + low cohesion |
| **Shotgun Surgery Risk** | High Ca on multiple unrelated modules simultaneously |

---

## 6. Scoring Service

### Purpose
Calculate the ECQS composite score and all additional research metrics, store score history, and produce trend data for dashboards and reports.

### Technology Stack
- **Runtime:** Python
- **Libraries:** NumPy, Pandas
- **Database:** PostgreSQL 16 + TimescaleDB extension
  - TimescaleDB provides efficient time-series queries for score history and trend aggregation

### ECQS Composite Calculation

The Scoring Service receives all signal evaluation results for an analysis and applies the weighted ECQS formula:

```
ECQS = (0.25 × MS) + (0.20 × AIS) + (0.20 × SS) + (0.15 × TS) + (0.10 × DS) + (0.10 × PS)
```

Each component score (MS, AIS, SS, TS, DS, PS) is derived from the signals within its category. The service also computes the five additional research metrics: AIS, MCI, TDRI, PRI, and BDS.

> **Full ECQS formula, component definitions, weight justifications, configurable profiles, and research metric formulas are specified in [Section 10](#10-scoring-engine--full-specification).**

### Score History

Every analysis produces a row in `ecqs_scores` (TimescaleDB hypertable), capturing:
- All six component scores
- All five research metrics
- The weight profile used
- Commit SHA and timestamp

This enables:
- **Point-in-time queries:** Score for any specific commit
- **Range queries:** Score history between two dates
- **Aggregated trends:** Weekly/monthly average score per repository

### Trend Data

The Scoring Service exposes pre-aggregated trend views consumed by the Reporting Service and Dashboard API:

| Trend View | Aggregation | Use Case |
|---|---|---|
| `daily_ecqs` | Daily average per repo | Detailed change tracking |
| `weekly_ecqs` | 7-day rolling average | Sprint-level reporting |
| `monthly_ecqs` | Calendar month average | Executive dashboards |
| `component_trends` | Per-component (MS/AIS/SS…) weekly | Targeted improvement tracking |
| `signal_trends` | Individual signal weekly average | Deep drill-down analysis |

---

## 7. AI Reasoning Service

### Purpose
Apply LLM-based semantic analysis to produce architectural assessments, comparative recommendations, refactoring plans, and human-readable interpretations of quality signals — going beyond what rule-based static analysis can detect.

### Technology Stack
- **Runtime:** Python
- **Orchestration:** LangChain
- **Primary Model:** Claude 3.5 Sonnet
- **Fallback Model:** GPT-4o
- **Self-hosted Option:** Llama 3 (air-gapped deployments)
- **Vector Store:** Pinecone (cloud) / Weaviate (self-hosted)

### When AI Analysis is Triggered

AI analysis is **not run on every analysis** — it is triggered conditionally to manage cost and latency:

- ECQS delta from previous analysis is **> 5 points** (regression or improvement)
- Any component score falls **below 75**
- A **security violation** is detected (always triggers SECURITY_TRIAGE)
- Explicitly requested via API (`force_ai: true`)

Estimated cost: **$0.03–$0.12 per triggered analysis**. Monthly cost caps are enforced per organisation.

### LLM Semantic Analysis

The AI layer performs semantic interpretation that static analysis cannot:

**Example — Static Analysis Alone:**
```
No SRP violation detected.
(The class has 12 methods within WMC threshold.)
```

**Example — AI Semantic Reasoning:**
```
This service class violates the Single Responsibility Principle.
Although its method count is within threshold, it manages three
distinct concerns: payment processing, customer notification,
and onboarding state management. Recommended decomposition:
PaymentService, NotificationService, OnboardingService.
Confidence: 0.87
```

### Prompt Types

#### `COMPARATIVE_ANALYSIS`
**Inputs:** Two implementations + their full signal vectors
**Output:** Ranked recommendation identifying the preferred implementation with justification per scoring dimension

```
Implementation B is preferred:
- Lower cyclomatic complexity (22 vs 65)
- Better separation of concerns (LCOM4: 1 vs 3)
- Higher testability score (91 vs 58)
- Lower efferent coupling (Ce: 4 vs 11)
Confidence: 0.91
```

#### `ARCHITECTURAL_REVIEW`
**Inputs:** Module dependency graph + layer violation list + declared architecture style
**Output:** Detected anti-patterns + alignment assessment against Clean Architecture / Hexagonal / DDD principles

#### `REFACTOR_PLAN`
**Inputs:** High-complexity function or class + current signal values
**Output:** Step-by-step refactoring plan with estimated complexity reduction per step and effort estimate in hours

#### `SECURITY_TRIAGE`
**Inputs:** OWASP violations detected by AST analysis
**Output:** CWE classification, exploitability assessment, and remediation priority ordering

#### `DEBT_NARRATIVE`
**Inputs:** TDRI breakdown per component
**Output:** Business-readable technical debt narrative suitable for engineering leadership reporting — translates engineering-hours into project risk language

### Structured Output Schema

All LLM responses are returned as validated JSON via function calling / structured outputs:

```json
{
  "issues": [
    {
      "type": "SRP_VIOLATION",
      "location": "src/services/UserService.ts:class:UserService",
      "severity": "HIGH",
      "description": "Class manages authentication, profile management, and email dispatch",
      "cwe_ref": null
    }
  ],
  "recommendations": [
    {
      "action": "Extract EmailService from UserService",
      "priority": 1,
      "effort_hours": 4
    }
  ],
  "confidence": 0.87,
  "reasoning_chain": "UserService contains sendWelcomeEmail(), sendPasswordReset(), and sendNotification() methods alongside updateProfile() and authenticate(). Email dispatch is a distinct bounded context..."
}
```

### Hallucination Mitigation

| Control | Implementation |
|---|---|
| **Evidence Anchoring** | All claims must reference a specific AST node location or signal value. Claims without evidence are rejected by the output validator. |
| **Confidence Threshold** | Insights with confidence < 0.65 are flagged as `low_confidence` in the UI and excluded from automated merge gate decisions. |
| **Human Review Queue** | Security-critical findings always enter a human review queue before surfacing as merge blocks. |
| **RAG Grounding** | Pinecone vector store contains embeddings of OWASP guidelines, architecture pattern definitions, and benchmark descriptions. All prompts retrieve relevant context before generation. |
| **Audit Trail** | Every prompt hash, model version, token count, response, and confidence score is persisted in `ai_insights` for full reproducibility. |

---

## 8. Reporting Service

### Purpose
Assemble analysis results into structured reports, serve dashboard data via API, generate PDF exports, and dispatch notifications.

### Technology Stack
- **Runtime:** Node.js
- **Database:** PostgreSQL (`reports`, `notifications`)
- **Email:** Nodemailer (development) / AWS SES (production)
- **Notifications:** Slack webhooks, GitHub PR check API

### Dashboard Data API

The Reporting Service is the primary data source for the React frontend. It exposes structured endpoints consumed by the dashboard:

| Data Feed | Endpoint | Content |
|---|---|---|
| Repository Overview | `GET /api/v1/repositories/{id}/scores` | Current ECQS + all component scores |
| Score History | `GET /api/v1/repositories/{id}/trends` | Time-series data for charting |
| Signal Breakdown | `GET /api/v1/analyses/{id}` | Per-signal values, benchmarks, deviations |
| AI Insights | `GET /api/v1/analyses/{id}/ai-insights` | LLM reasoning output, recommendations |
| Comparative View | `POST /api/v1/compare` | Side-by-side analysis of two implementations |
| Benchmark Comparison | `GET /api/v1/benchmarks/{lang}/{fw}` | Repository scores vs industry benchmark percentiles |

### Dashboard Panels

| Panel | Data Displayed |
|---|---|
| **Repository Overview** | Overall ECQS, Technical Debt (TDRI), Risk Level, Production Readiness (PRI) |
| **Signal Breakdown** | Per-category scores (MS, AIS, SS, TS, DS, PS) visualised via Recharts |
| **Score Trend** | ECQS over time — daily, weekly, monthly aggregation |
| **Benchmark Comparison** | Repository percentile position vs industry benchmark distribution |
| **AI Insights Panel** | Top risks, refactoring opportunities, architectural issues |

### PDF Export

The Reporting Service generates downloadable PDF analysis reports on demand via `GET /api/v1/reports/{id}/pdf`.

**PDF Report Contents:**

```
1. Executive Summary
   └── ECQS, component scores, risk level, production readiness

2. Signal Analysis
   └── Per-signal values with benchmark deviation indicators

3. Benchmark Comparison
   └── Repository vs industry profile (P25 / P50 / P75 / P90)

4. AI Insights
   └── Architectural assessment, top risks, refactoring recommendations

5. Technical Debt Report
   └── TDRI breakdown — engineering-hours by category

6. Trend History
   └── Score trajectory over the last 90 days

7. Remediation Roadmap
   └── Prioritised action list with effort estimates
```

### Notification Dispatch

| Notification Type | Trigger | Channel |
|---|---|---|
| **Analysis Complete** | Analysis job finishes | Email + Slack |
| **Quality Regression** | ECQS drops > 5 points vs previous analysis | Email + Slack |
| **Critical Security Risk** | Security Score < 50 or OWASP Critical detected | Email + Slack + GitHub PR Comment |
| **PR Merge Blocked** | AIS < 75 or SS < 70 at merge time | GitHub PR Check (blocking) |
| **Monthly Digest** | First Monday of each month | Email |

---

## 9. Signal Extraction Engine — Full Specification

A **signal** is a measurable, extractable quality indicator derived from source code through static analysis without code execution. Every signal has a formal mathematical definition, a language-specific computation method via Tree-sitter, and is validated against a benchmark range derived from the benchmark corpus (P50 value).

Signals are stored in the `quality_signals` table with columns: `signal_id`, `name`, `formula`, `category`, `unit`, `language_scope`.

---

### 9.1 Complexity Signals

Extracted via Tree-sitter AST traversal and custom control flow walkers. Feed the **Performance Score (PS)** and contribute to the **Maintainability Index (MI)**.

| Signal | Formula / Definition | Tool | Enterprise Benchmark |
|---|---|---|---|
| **Cyclomatic Complexity** | `CC = E − N + 2P` where E = edges, N = nodes, P = connected components in the control flow graph. McCabe (1976). | Tree-sitter + custom CFG walker | ≤ 10 per function · Warning > 15 · Critical > 25 |
| **Cognitive Complexity** | SonarSource weighted penalty model: `score += nesting_depth × 2` per nested structure, `+1` per boolean operator, `+1` per recursion. Measures mental effort, not path count. | Custom AST walker | ≤ 15 per function (ISO 25010 aligned) |
| **Nesting Depth** | Maximum depth of nested control structures (`if` / `for` / `while` / `try`), counted recursively. | AST depth traversal | ≤ 4 levels · Warning > 5 · Critical > 7 |
| **Function Length** | Physical lines of code per function, excluding blank lines and comment-only lines. | LOC counter | ≤ 25 lines · Warning > 40 · Critical > 75 |
| **Parameter Count** | Count of positional + keyword parameters in a function signature. High counts indicate missing abstractions. | AST node count | ≤ 5 · Warning > 7 · Critical > 10 |
| **WMC (Weighted Methods per Class)** | `WMC = Σ CC(method_i)` for all methods in a class. Aggregate Cyclomatic Complexity at class level. God Class predictor. | Aggregate CC across class methods | ≤ 50 total · Warning > 75 · Critical > 120 |

---

### 9.2 Maintainability Signals

Feed the **Maintainability Score (MS)** — the highest-weighted ECQS component at 25%.

| Signal | Formula / Definition | Detection Method | Enterprise Benchmark |
|---|---|---|---|
| **Code Duplication** | `Dup% = (duplicated LOC / total LOC) × 100`. Token-sequence clone detection covering Type-1 (exact), Type-2 (renamed identifiers), Type-3 (near-miss with minor modifications). | Token-sequence matching across file pairs | ≤ 3% · Warning > 5% · Critical > 10% |
| **Afferent Coupling (Ca)** | Count of classes outside a module that depend on classes within it. High Ca = high responsibility. Makes a module difficult to change without breaking dependants. | Module dependency graph in-degree | ≤ 8 per module |
| **Efferent Coupling (Ce)** | Count of classes inside a module that depend on classes outside it. `Instability I = Ce / (Ca + Ce)`. High Ce = fragile, hard to test in isolation. | Module dependency graph out-degree | ≤ 8 per module |
| **LCOM4** | Lack of Cohesion of Methods (version 4). Count of connected components in the class method graph, where two methods are connected if they share an instance variable or one calls the other. LCOM4 = 1: fully cohesive. LCOM4 > 1: split responsibilities. | Connected component analysis on class method graph | ≤ 1 · Warning > 2 |
| **Maintainability Index (MI)** | `MI = 171 − 5.2 × ln(HV) − 0.23 × CC − 16.2 × ln(LOC)` where HV = Halstead Volume. Composite metric incorporating information density, code complexity, and size. Oman & Hagemeister (1992). | Computed from Halstead, CC, and LOC extractors | ≥ 65 · Warning < 50 |

---

### 9.3 Architecture Signals

Feed the **Architectural Integrity Score (AIS)** via the penalty-based formula. Detection methods combine dependency graph analysis and AI semantic reasoning.

| Signal | Definition | Detection Method | Benchmark / Threshold |
|---|---|---|---|
| **Layer Violations** | Import from architecturally disallowed layer — e.g. a domain entity importing from an infrastructure adapter in Clean Architecture. Detected by comparing import paths against the declared layer ordering map. | Module dependency graph + layer rule map | 0 violations = target. Each violation deducts 5 points from AIS. |
| **Circular Dependencies** | Two or more modules that directly or transitively depend on each other, forming a cycle. Prevents independent testing and change of either module. | Tarjan's Strongly Connected Components (SCC) algorithm on dependency graph | 0 cycles = target. Each cycle deducts 10 points from AIS. |
| **God Class** | A class simultaneously exhibiting: method count > 20 AND LOC > 500 AND WMC > 120. All three conditions required to avoid false positives on large but focused utility classes. | Composite threshold rule across WMC, LOC, and method count extractors | 0 God Classes = target. Each deducts 15 points from AIS. |
| **Architectural Anti-Patterns** | Fat Controllers, Anemic Domain Models, Service Sprawl, Shotgun Surgery risks. Require semantic understanding of intent — detected by AI reasoning layer (ARCHITECTURAL_REVIEW prompt) rather than rule-based extraction. | AI Reasoning — ARCHITECTURAL_REVIEW prompt type | Each confirmed anti-pattern deducts 8 points from AIS. |

> **Note:** Unlike Complexity and Maintainability signals, Architecture signals feed a **penalty-based** score rather than a weighted average. The AIS formula is: `AIS = 100 − (ΣLayerViolations × 5) − (ΣCircularDeps × 10) − (GodClassCount × 15) − (AntiPatternCount × 8)`, minimum 0.

---

### 9.4 Security Signals

Feed the **Security Score (SS)** — equal weight to AIS at 20% of ECQS, reflecting regulatory requirements.

| Signal | Definition | Detection Method | Benchmark |
|---|---|---|---|
| **OWASP Top 10** | Covers all ten OWASP 2021 categories: SQL injection sinks, XSS output points, path traversal, insecure deserialisation, broken authentication patterns, SSRF, XXE, and others. Detected via AST data-flow analysis from input sources to dangerous output sinks. | AST pattern matching + taint-style source-to-sink analysis | 0 critical violations. Each finding classified by OWASP category and CWE ID. |
| **Secrets Exposure** | API keys, tokens, passwords, and private credentials hardcoded in source files. Dual detection: (1) Shannon entropy analysis flags high-entropy strings as likely secrets; (2) Regex patterns match known credential formats (AWS access keys, JWT headers, PEM headers, etc.). | `H(X) = −Σ p(x) log₂ p(x)` entropy scoring + credential regex | 0 secrets exposed. Any finding is a Critical violation. |
| **Dependency Vulnerabilities** | Known CVEs in declared dependency manifests: `package.json`, `requirements.txt`, `pom.xml`, `go.mod`, `Gemfile.lock`. Integrates with OSV.dev (Open Source Vulnerability) API for current CVE data without requiring a proprietary vulnerability database. | OSV.dev API query per dependency + version | 0 Critical CVEs · Warning: any High CVE · Review: any Medium CVE |

---

### 9.5 Testing Signals

Feed the **Testing Score (TS)** — weighted at 15%, deliberately lower than structural signals as a lagging indicator.

| Signal | Definition | Detection Method | Benchmark |
|---|---|---|---|
| **Test-to-Code Ratio** | `Ratio = Test file LOC / Production file LOC`. Static proxy for test coverage requiring no runtime execution. File classification uses naming conventions (`*.test.ts`, `*_test.py`, `*_spec.rb`, `/tests/`, `/spec/` directories) and import graph analysis. | File classifier + LOC counter | ≥ 0.5 (1 line of test per 2 lines of production code) · Warning < 0.3 |
| **Test Density** | `Density = test_function_count / production_function_count`. Measures breadth of testing. Distinct from Test-to-Code Ratio — a few very long test functions can achieve high ratio with low density. | AST function count in test files vs production files | ≥ 0.8 test functions per production function · Warning < 0.5 |
| **Test Reliability** | Detection of test anti-patterns that produce unreliable or meaningless tests: time-dependent assertions, hardcoded `sleep()` calls, tests with no `assert` statements, swallowed exceptions in test bodies, always-passing conditional assertions. | AST pattern matching within classified test files | 0 reliability anti-patterns · Warning > 2 · Critical > 5 |

---

### 9.6 Documentation Signals

Feed the **Documentation Score (DS)** — lowest equal weight at 10%, reflecting context-dependence.

| Signal | Definition | Detection Method | Benchmark |
|---|---|---|---|
| **API Documentation Coverage** | `Coverage% = (documented public symbols / total public symbols) × 100`. Counts exported/public functions, classes, and methods that have an associated JSDoc block, Python docstring, Java Javadoc, or OpenAPI annotation. Internal/private members excluded. | AST export-node traversal + adjacent comment-node pairing | ≥ 80% · Warning < 60% · Critical < 30% |
| **Comment Density** | Ratio of comment lines to total code lines. Used as secondary signal only — high density does not guarantee useful comments. Flagged only when extremely low on large files (> 500 LOC). | LOC counter with comment-node classification | > 0.05 on files > 500 LOC |
| **ADR References** | Presence of links to Architecture Decision Records (ADRs) within module-level or class-level documentation comments. Indicates documentation maturity beyond inline comments. | Regex pattern matching for ADR link formats in comment nodes | Informational — not penalised, tracked as maturity indicator |

---

## 10. Scoring Engine — Full Specification

### 10.1 ECQS Formula

**Enterprise Code Quality Score (ECQS)** is the primary composite index producing a continuous 0–100 score.

```
ECQS = (0.25 × MS) + (0.20 × AIS) + (0.20 × SS) + (0.15 × TS) + (0.10 × DS) + (0.10 × PS)
```

| Variable | Full Name | Score Range |
|---|---|---|
| MS | Maintainability Score | 0–100 |
| AIS | Architectural Integrity Score | 0–100 |
| SS | Security Score | 0–100 |
| TS | Testing Score | 0–100 |
| DS | Documentation Score | 0–100 |
| PS | Performance Score | 0–100 |

ECQS differs from SonarQube's Quality Gate (binary pass/fail) by producing a continuous score — enabling trend tracking, comparative ranking, and incremental improvement measurement.

---

### 10.2 Component Weights & Justifications

| Component | Abbr | Weight | Justification |
|---|---|---|---|
| **Maintainability Score** | MS | 25% | Largest long-term cost driver in enterprise software (ISO 25010 §4.2). Duplication and coupling directly predict change cost and time-to-modify. |
| **Architectural Integrity Score** | AIS | 20% | Architecture violations compound silently over time (Lehman's Laws of Software Evolution). Layer violations and circular dependencies are leading technical debt indicators. |
| **Security Score** | SS | 20% | OWASP defines security as a first-class quality attribute. Equal weight to architecture reflects regulatory environments (GDPR, HIPAA, PCI-DSS). |
| **Testing Score** | TS | 15% | Test coverage is a validated predictor of defect rate (Nagappan et al., 2006). Weighted lower than structural signals as a lagging indicator rather than a leading one. |
| **Documentation Score** | DS | 10% | Measurable via API coverage and comment density. Lower weight because documentation quality is more context-dependent than structural signals. |
| **Performance Score** | PS | 10% | Static proxies only: algorithmic complexity detection and N+1 query pattern detection. Runtime profiling is out of scope. Weight reflects the limitation of static performance measurement. |

---

### 10.3 Configurable Weight Profiles

Static global weights are replaced by named **Weight Profiles** stored per organisation. This allows context-appropriate scoring without changing the ECQS formula.

| Profile | MS | AIS | SS | TS | DS | PS | Suited For |
|---|---|---|---|---|---|---|---|
| **Security-Critical** | 20% | 25% | 35% | 10% | 5% | 5% | Fintech, healthcare, government |
| **Legacy Modernisation** | 35% | 30% | 10% | 20% | 5% | 0% | Teams actively reducing technical debt |
| **Startup Velocity** | 20% | 15% | 25% | 30% | 5% | 5% | Early-stage products, rapid iteration |
| **Research Default** | 25% | 20% | 20% | 15% | 10% | 10% | Benchmarking studies, academic research |

Weight profiles are versioned. Historical scores retain the profile that was active at analysis time.

---

### 10.4 Additional Research Metrics

Five companion metrics provide additional analytical lenses beyond ECQS.

#### Architectural Integrity Score (AIS)

```
AIS = 100
    − (Σ LayerViolations  × 5)
    − (Σ CircularDeps     × 10)
    − (GodClassCount      × 15)
    − (AntiPatternCount   × 8)

Minimum: 0
```

Penalty-based scoring. Each penalty weight is derived from cost-of-change literature (Fowler, *Refactoring*, 2018). Penalty magnitude reflects relative remediation effort.

---

#### Maintainability Confidence Index (MCI)

```
MCI = (MI_normalised × 0.4)
    + ((1 − DuplicationRate) × 0.3)
    + (LCOM_score × 0.3)
```

Predicts **long-term change cost** rather than current state. Distinguishes from ECQS-MS by focusing on temporal confidence — a codebase can have acceptable current complexity but poor MCI if duplication is high (debt accumulates with each new feature).

---

#### Technical Debt Risk Index (TDRI)

```
TDRI = CC_excess_hours
     + Duplication_remediation_hours
     + Violation_fix_hours
```

Expressed in **engineering-hours** using the SQALE (Software Quality Assessment based on Lifecycle Expectations) cost model. Converts abstract quality signals into business-readable debt estimates. Validated against SonarQube SQALE benchmarks.

**Example output:** "This repository carries approximately 340 engineering-hours of remediation debt, of which 180 hours is attributable to code duplication in the payment module."

---

#### Production Readiness Index (PRI)

```
PRI = (SS × 0.35)
    + (TS × 0.30)
    + (ErrorHandlingCoverage × 0.20)
    + (LoggingCoverage × 0.15)
```

Predicts **deployment safety**. Error handling and logging coverage are detected via AST pattern matching (try/catch coverage, structured logging call detection). Weighted toward security and testing as the most critical pre-production factors.

---

#### Benchmark Deviation Score (BDS)

```
BDS = (1/N) × Σ |signal_i − benchmark_i| / benchmark_i × 100
```

Mean Absolute Percentage deviation from industry benchmark P50 values across all N signals.

| BDS Range | Interpretation |
|---|---|
| 0–10 | Strong benchmark alignment |
| 11–20 | Moderate deviation — review flagged signals |
| 21–30 | Significant divergence — structural improvement needed |
| > 30 | High divergence — major deviation from enterprise standards |

---

## 11. Benchmark Knowledge Repository

### 11.1 Data Sources

The benchmark repository is built and maintained from four tiers of data:

#### Primary — Open-Source Repository Mining
- Analyse the top-1,000 GitHub repositories per language, ranked by stars, forks, and contributor count
- Filter for actively maintained projects: commits within 6 months, issue response rate > 70%
- Run the platform's own signal extraction engine against each repository
- Compute signal percentile distributions: **P25, P50, P75, P90**
- P50 becomes the target benchmark value; P90 informs critical thresholds

#### Secondary — Academic Dataset Integration
- Import validated research datasets: PROMISE repository, Qualitas Corpus, DaQo dataset
- Cross-reference with defect and maintainability outcome data where available
- Validates signal-to-outcome correlations before including signals in the ECQS formula

#### Tertiary — Industry Partner Calibration
- Partner with 5–10 enterprise organisations contributing anonymised, aggregated signal data
- Data contributed in exchange for platform access and custom benchmark profiles
- Enables industry-specific benchmarks: fintech, healthcare, e-commerce, government

#### Ongoing — Community Contribution
- Organisations opt-in to contributing their anonymised, aggregated signal data
- Benchmark updated **quarterly** with statistical significance testing before any threshold changes
- Changes to benchmark values are versioned — existing analyses are not retroactively re-scored

### 11.2 Benchmark Categories

| Category | Examples |
|---|---|
| **Enterprise Architecture** | Clean Architecture, Layered Architecture, Hexagonal Architecture, Domain-Driven Design |
| **Coding Standards** | SOLID, DRY, KISS, YAGNI |
| **Security Standards** | OWASP Top 10, CWE/SANS Top 25 |
| **Maintainability Standards** | ISO 25010, SQALE Model, Maintainability Index |

---

## 12. Database Schema

### Core Tables

#### `quality_signals`
Defines the catalogue of all measurable signals.

| Column | Type | Description |
|---|---|---|
| `signal_id` | UUID PK | Unique signal identifier |
| `name` | VARCHAR(100) | Human-readable signal name |
| `formula` | TEXT | Formal mathematical definition |
| `category` | ENUM | `complexity` / `maintainability` / `architecture` / `security` / `testing` / `documentation` |
| `unit` | VARCHAR(50) | Unit of measurement (count, %, hours, ratio) |
| `language_scope` | TEXT[] | Languages this signal applies to (`['*']` = all) |
| `created_at` | TIMESTAMPTZ | — |

---

#### `benchmark_profiles`
Defines the dimensions of a benchmark profile.

| Column | Type | Description |
|---|---|---|
| `profile_id` | UUID PK | Unique profile identifier |
| `language` | VARCHAR(50) | e.g. `typescript`, `python`, `java` |
| `framework` | VARCHAR(100) | e.g. `nestjs`, `django`, `spring` (nullable = any) |
| `industry` | VARCHAR(100) | e.g. `fintech`, `healthcare` (nullable = any) |
| `architecture_style` | VARCHAR(100) | e.g. `clean_architecture`, `layered` (nullable = any) |
| `version` | VARCHAR(20) | Benchmark version string |
| `sample_size` | INTEGER | Number of repositories in the corpus for this profile |
| `last_updated` | TIMESTAMPTZ | Last corpus refresh date |

---

#### `benchmark_values`
Stores the actual percentile distributions per signal per profile.

| Column | Type | Description |
|---|---|---|
| `value_id` | UUID PK | — |
| `profile_id` | UUID FK → `benchmark_profiles` | — |
| `signal_id` | UUID FK → `quality_signals` | — |
| `p25` | NUMERIC | 25th percentile value |
| `p50` | NUMERIC | Median — used as benchmark target |
| `p75` | NUMERIC | 75th percentile |
| `p90` | NUMERIC | 90th percentile — informs critical threshold |
| `warning_threshold` | NUMERIC | Value triggering Warning classification |
| `critical_threshold` | NUMERIC | Value triggering Violation classification |
| `sample_size` | INTEGER | Repositories contributing to this distribution |
| `last_updated` | TIMESTAMPTZ | — |

---

#### `weight_profiles`
Stores configurable ECQS weight configurations per organisation.

| Column | Type | Description |
|---|---|---|
| `profile_id` | UUID PK | — |
| `org_id` | UUID FK → `organisations` | Owning organisation |
| `name` | VARCHAR(100) | e.g. `Security-Critical`, `Research Default` |
| `component_weights` | JSONB | `{"ms": 0.25, "ais": 0.20, "ss": 0.20, "ts": 0.15, "ds": 0.10, "ps": 0.10}` |
| `description` | TEXT | — |
| `is_default` | BOOLEAN | One default per organisation |
| `created_at` | TIMESTAMPTZ | — |

---

#### `scoring_rules`
Defines the rule engine logic per signal.

| Column | Type | Description |
|---|---|---|
| `rule_id` | UUID PK | — |
| `signal_id` | UUID FK → `quality_signals` | — |
| `profile_id` | UUID FK → `benchmark_profiles` | Nullable = applies to all profiles |
| `threshold_value` | NUMERIC | Trigger value |
| `operator` | ENUM | `gt` / `lt` / `gte` / `lte` / `eq` |
| `severity` | ENUM | `compliant` / `warning` / `violation` |
| `penalty` | NUMERIC | Points deducted from component score |
| `remediation_hint` | TEXT | Short actionable guidance shown in UI |
| `priority` | INTEGER | Rule evaluation order (lower = evaluated first) |

---

#### `repositories`
Registry of analysed repositories.

| Column | Type | Description |
|---|---|---|
| `repo_id` | UUID PK | — |
| `org_id` | UUID FK → `organisations` | — |
| `url` | TEXT | GitHub / GitLab URL |
| `provider` | ENUM | `github` / `gitlab` / `bitbucket` / `upload` |
| `language` | VARCHAR(50) | Primary language (detected) |
| `framework` | VARCHAR(100) | Primary framework (detected or declared) |
| `industry` | VARCHAR(100) | Declared by org admin |
| `architecture_style` | VARCHAR(100) | Declared by org admin |
| `weight_profile_id` | UUID FK → `weight_profiles` | ECQS weight profile for this repo |
| `created_at` | TIMESTAMPTZ | — |

---

#### `analyses`
Tracks each analysis job.

| Column | Type | Description |
|---|---|---|
| `analysis_id` | UUID PK | — |
| `repo_id` | UUID FK → `repositories` | — |
| `commit_sha` | VARCHAR(64) | Git commit SHA |
| `branch` | VARCHAR(255) | Branch name |
| `triggered_by` | ENUM | `pr_webhook` / `push_webhook` / `api` / `scheduled` |
| `trigger_ref` | TEXT | PR number, commit SHA, or API request ID |
| `status` | ENUM | `queued` / `parsing` / `evaluating` / `scoring` / `ai_analysis` / `complete` / `failed` |
| `created_at` | TIMESTAMPTZ | — |
| `completed_at` | TIMESTAMPTZ | — |

---

#### `signal_results`
Raw signal values extracted per analysis. One row per signal per analysis.

| Column | Type | Description |
|---|---|---|
| `result_id` | UUID PK | — |
| `analysis_id` | UUID FK → `analyses` | — |
| `signal_id` | UUID FK → `quality_signals` | — |
| `value` | NUMERIC | Extracted signal value |
| `benchmark_p50` | NUMERIC | Benchmark median at time of analysis |
| `deviation` | NUMERIC | `(value − benchmark_p50) / benchmark_p50 × 100` |
| `classification` | ENUM | `compliant` / `warning` / `violation` |
| `severity` | INTEGER | 0 (compliant) to 10 (critical violation) |
| `penalty` | NUMERIC | Points deducted from component score |
| `remediation_hint` | TEXT | From matched scoring rule |

---

#### `ecqs_scores`
TimescaleDB hypertable. One row per completed analysis. Partitioned by `created_at`.

| Column | Type | Description |
|---|---|---|
| `score_id` | UUID PK | — |
| `analysis_id` | UUID FK → `analyses` | — |
| `repo_id` | UUID FK → `repositories` | Denormalised for time-series query performance |
| `created_at` | TIMESTAMPTZ | Hypertable partition key |
| `weight_profile_id` | UUID FK → `weight_profiles` | Profile used for this calculation |
| `ecqs` | NUMERIC(5,2) | Overall ECQS (0–100) |
| `ms` | NUMERIC(5,2) | Maintainability Score |
| `ais` | NUMERIC(5,2) | Architectural Integrity Score |
| `ss` | NUMERIC(5,2) | Security Score |
| `ts` | NUMERIC(5,2) | Testing Score |
| `ds` | NUMERIC(5,2) | Documentation Score |
| `ps` | NUMERIC(5,2) | Performance Score |
| `mci` | NUMERIC(5,2) | Maintainability Confidence Index |
| `tdri` | NUMERIC(10,2) | Technical Debt Risk Index (engineering-hours) |
| `pri` | NUMERIC(5,2) | Production Readiness Index |
| `bds` | NUMERIC(5,2) | Benchmark Deviation Score |

---

#### `ai_insights`
Audit log of all LLM reasoning outputs.

| Column | Type | Description |
|---|---|---|
| `insight_id` | UUID PK | — |
| `analysis_id` | UUID FK → `analyses` | — |
| `prompt_type` | ENUM | `comparative_analysis` / `architectural_review` / `refactor_plan` / `security_triage` / `debt_narrative` |
| `prompt_hash` | VARCHAR(64) | SHA-256 of the full prompt (for reproducibility) |
| `model` | VARCHAR(100) | e.g. `claude-3-5-sonnet`, `gpt-4o` |
| `model_version` | VARCHAR(50) | Pinned model version |
| `prompt_tokens` | INTEGER | — |
| `completion_tokens` | INTEGER | — |
| `response_json` | JSONB | Full structured LLM response |
| `confidence` | NUMERIC(3,2) | 0.00–1.00 |
| `low_confidence` | BOOLEAN | `TRUE` if confidence < 0.65 |
| `created_at` | TIMESTAMPTZ | — |

---

*End of Technical Specification — CodeLens Enterprise v1.0*
