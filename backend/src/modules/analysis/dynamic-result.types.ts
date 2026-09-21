// Documents the AnalysisResult(kind: "dynamic").payload shape the dynamic
// worker writes - re-exported rather than redefined since
// dynamic-test-detector.ts's DynamicTestState/DynamicTestResult already are
// that exact shape (payload = { ecosystem, state, reason, exitCode,
// durationMs, timedOut }, see dynamic.worker.ts).
export type { DynamicTestState, DynamicTestResult } from "@infra/sandbox/dynamic-test-detector";
