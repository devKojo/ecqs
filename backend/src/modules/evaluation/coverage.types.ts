// Re-exported here rather than redefined: this IS the exact shape written
// into Analysis.coverage (a Json column) by the static worker, straight
// from repo-sampler.ts's return value - one source of truth for what that
// column contains.
export type { CoverageMetadata } from "@infra/sampling/repo-sampler";
