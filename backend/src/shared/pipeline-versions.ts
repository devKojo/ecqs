// Single source of truth for the Repo Analysis pipeline's version stamps.
// Every worker/service that writes an Analysis/Evaluation/ECQSScore row
// imports from here instead of inventing a local placeholder, so "same
// commit + same version => same sample/score" (spec's reproducibility
// requirement) stays auditable by grep rather than scattered string literals.
//
// Bump convention:
// - ANALYSIS_VERSION: the static/dynamic/AI worker logic changes what
//   metrics get collected or how (a pipeline-shape change).
// - SAMPLING_VERSION: the file-sampling algorithm itself changes (affects
//   which files get selected for a given commit + seed).
// - METRIC_VERSION: a normalisation formula in signal-definitions.ts changes. The method registry
//   (modules/scoring/method-registry.ts) hashes each formula; method-registry.test.ts fails until the method's
//   semver is bumped and method-registry.lock.json regenerated, so a formula cannot change unnoticed.
//   1.1.0: added the `apiHazardPenalty` security metric (deprecated/insecure API findings), which lowers
//   Security - and so ECQS - for code that uses such APIs; scores under 1.0.0 are not directly comparable.
// - WEIGHT_VERSION: the weight-profile *resolution* logic changes (not when
//   a user merely picks a different named profile - that's already captured
//   by Evaluation.weights).
export const ANALYSIS_VERSION = "1.0.0";
export const SAMPLING_VERSION = "1.0.0";
export const METRIC_VERSION = "1.1.0";
export const WEIGHT_VERSION = "1.0.0";

// Version of the Workspace (snippet) scoring policy. Separate from METRIC_VERSION because Repo Analysis scoring is
// unchanged by it.
// 1.1.0: baseline (METRIC_VERSION 1.1.0 behaviour): the three dependency-CVE signals were always scored, as zero
//   counts (100) when the input had no manifest or the OSV lookup failed.
// 1.2.0: those signals are scored only when a manifest was analysed and OSV answered; otherwise they are excluded
//   from the Security mean and reported as NOT_APPLICABLE / FAILED. Security (and so ECQS) is lower for snippets
//   with findings and no manifest, so 1.1.0 and 1.2.0 Workspace scores are not directly comparable.
// 1.3.0: the two ESLint density signals are scored only for JavaScript and TypeScript; for other languages they are
//   excluded from the Maintainability mean instead of scoring a stand-in clean 100. Maintainability (and so ECQS) can
//   be lower for non-JS/TS snippets, so 1.2.0 and 1.3.0 Workspace scores are not directly comparable.
export const WORKSPACE_METRIC_VERSION = "1.3.0";
// Missing-data policy for components with no measurement in the Workspace (AIS, TS): see the traceability spec 10.2.
export const WORKSPACE_POLICY_ID = "LEGACY_CONSTANTS_V1";
