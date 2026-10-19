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
// - METRIC_VERSION: signal-category-map.ts's normalisation formulas change.
//   1.1.0: added the `apiHazardPenalty` security metric (deprecated/insecure API findings), which lowers
//   Security - and so ECQS - for code that uses such APIs; scores under 1.0.0 are not directly comparable.
// - WEIGHT_VERSION: the weight-profile *resolution* logic changes (not when
//   a user merely picks a different named profile - that's already captured
//   by Evaluation.weights).
export const ANALYSIS_VERSION = "1.0.0";
export const SAMPLING_VERSION = "1.0.0";
export const METRIC_VERSION = "1.1.0";
export const WEIGHT_VERSION = "1.0.0";
