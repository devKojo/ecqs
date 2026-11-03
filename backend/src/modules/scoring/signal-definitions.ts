// The ECQS signal normalisers as data (traceability spec 6.4 and 7). Scoring and the method registry both read this
// table, so the formula the code runs and the formula the registry documents cannot drift apart: change a row here and
// both change, along with the method's content hash.
//
// To change a threshold or slope: edit the row, bump the method version in method-registry.ts, regenerate
// method-registry.lock.json (see method-registry.test.ts), and bump METRIC_VERSION or WORKSPACE_METRIC_VERSION in
// shared/pipeline-versions.ts as appropriate.

export type EcqsComponent = "maintainability" | "architecturalIntegrity" | "security" | "testing" | "documentation" | "performance";

// Each kind is one family of the piecewise-linear normalisers the specification uses. All results are clamped to 0-100.
export type NormaliserSpec =
  // 100 - slope * v
  | { kind: "linearPenalty"; slope: number }
  // 100 - slope * max(0, v - grace): a signal at or below `grace` scores 100
  | { kind: "gracePenalty"; grace: number; slope: number }
  // v, already on a 0-100 scale
  | { kind: "identity" }
  // 0 if v > 0, else 100 (a count where any occurrence fails the signal)
  | { kind: "anyIsZero" }
  // (v / fullAt) * 100: full marks at `fullAt` and above
  | { kind: "ratio"; fullAt: number };

export type DerivationClass = "SOURCE_FAITHFUL" | "SOURCE_ADAPTED" | "HEURISTIC_ORIGINAL" | "CALIBRATED";

export interface SignalDefinition {
  name: string;
  component: Exclude<EcqsComponent, "architecturalIntegrity">;
  normaliser: NormaliserSpec;
  unit: string;
  derivationClass: DerivationClass;
  // What the technical documentation (section 6.7 and the spec's Appendix A) cites for the underlying idea. These
  // do not validate the ECQS formula; the registry carries them so the limit is stated next to the formula.
  documentedBasis?: string;
  notes?: string[];
}

export const SIGNAL_DEFINITIONS: readonly SignalDefinition[] = [
  // Maintainability
  { name: "eslintErrorDensity", component: "maintainability", normaliser: { kind: "linearPenalty", slope: 20 }, unit: "per 100 LOC", derivationClass: "HEURISTIC_ORIGINAL", notes: ["JS/TS only"] },
  { name: "eslintWarningDensity", component: "maintainability", normaliser: { kind: "linearPenalty", slope: 10 }, unit: "per 100 LOC", derivationClass: "HEURISTIC_ORIGINAL", notes: ["JS/TS only"] },
  {
    name: "duplicationPercent",
    component: "maintainability",
    normaliser: { kind: "linearPenalty", slope: 10 },
    unit: "percent",
    derivationClass: "HEURISTIC_ORIGINAL",
    documentedBasis: "Token-shingle clone proxy (Broder 1997; Kamiya et al. 2002); the 10 percent cut-off is a heuristic",
  },
  {
    name: "avgFunctionLength",
    component: "maintainability",
    normaliser: { kind: "gracePenalty", grace: 25, slope: 2 },
    unit: "lines",
    derivationClass: "HEURISTIC_ORIGINAL",
    documentedBasis: "Heitlager et al. 2007 (the 25-line grace and the slope are heuristic)",
  },
  {
    name: "avgAfferentCoupling",
    component: "maintainability",
    normaliser: { kind: "gracePenalty", grace: 8, slope: 10 },
    unit: "dependents per module",
    derivationClass: "HEURISTIC_ORIGINAL",
    documentedBasis: "Stevens et al. 1974; Chidamber and Kemerer 1994; the threshold of 8 comes from the specification",
    notes: ["Repo Analysis only"],
  },
  {
    name: "avgEfferentCoupling",
    component: "maintainability",
    normaliser: { kind: "gracePenalty", grace: 8, slope: 10 },
    unit: "dependencies per module",
    derivationClass: "HEURISTIC_ORIGINAL",
    documentedBasis: "Stevens et al. 1974; Chidamber and Kemerer 1994; the threshold of 8 comes from the specification",
    notes: ["Repo Analysis only"],
  },
  { name: "aiQualityScore", component: "maintainability", normaliser: { kind: "identity" }, unit: "score 0-100", derivationClass: "HEURISTIC_ORIGINAL", notes: ["LLM-derived and not reproducible", "Repo Analysis only"] },

  // Security
  {
    name: "secretsFound",
    component: "security",
    normaliser: { kind: "anyIsZero" },
    unit: "count",
    derivationClass: "HEURISTIC_ORIGINAL",
    documentedBasis: "Shannon 1948; Meli et al. 2019 (the entropy threshold is a heuristic)",
    notes: ["Defined for whole-number counts"],
  },
  {
    name: "owaspFindingsCount",
    component: "security",
    normaliser: { kind: "linearPenalty", slope: 20 },
    unit: "count",
    derivationClass: "HEURISTIC_ORIGINAL",
    documentedBasis: "OWASP Top 10 2021 and CWE tags; pattern-based, not taint analysis",
  },
  {
    name: "apiHazardPenalty",
    component: "security",
    normaliser: { kind: "linearPenalty", slope: 1 },
    unit: "points 0-100",
    derivationClass: "HEURISTIC_ORIGINAL",
    documentedBasis: "A 59-rule catalogue marked provisional",
    notes: ["Already a penalty in points: min(100, 25*critical + 15*high + 8*medium + 3*low), so it maps one to one"],
  },
  { name: "dependencyVulnCriticalCount", component: "security", normaliser: { kind: "linearPenalty", slope: 50 }, unit: "count", derivationClass: "HEURISTIC_ORIGINAL", documentedBasis: "OSV.dev data" },
  { name: "dependencyVulnHighCount", component: "security", normaliser: { kind: "linearPenalty", slope: 20 }, unit: "count", derivationClass: "HEURISTIC_ORIGINAL", documentedBasis: "OSV.dev data" },
  { name: "dependencyVulnMediumCount", component: "security", normaliser: { kind: "linearPenalty", slope: 5 }, unit: "count", derivationClass: "HEURISTIC_ORIGINAL", documentedBasis: "OSV.dev data" },

  // Testing
  {
    name: "testToCodeRatio",
    component: "testing",
    normaliser: { kind: "ratio", fullAt: 0.5 },
    unit: "test LOC / production LOC",
    derivationClass: "HEURISTIC_ORIGINAL",
    documentedBasis: "Zaidman et al. 2011",
    notes: ["Repo Analysis only"],
  },
  { name: "dynamicAnalysisSuccess", component: "testing", normaliser: { kind: "identity" }, unit: "binary 0 or 100", derivationClass: "HEURISTIC_ORIGINAL", notes: ["Binary outcome mapped to 0 or 100", "Repo Analysis only"] },

  // Documentation
  {
    name: "docCoveragePercent",
    component: "documentation",
    normaliser: { kind: "identity" },
    unit: "percent",
    derivationClass: "SOURCE_ADAPTED",
    documentedBasis: "de Souza et al. 2005; coverage is not quality",
  },

  // Performance
  {
    name: "avgCyclomaticComplexity",
    component: "performance",
    normaliser: { kind: "gracePenalty", grace: 10, slope: 6.67 },
    unit: "decision points per function plus 1",
    derivationClass: "HEURISTIC_ORIGINAL",
    documentedBasis: "Metric: McCabe 1976; Watson and McCabe 1996. The normaliser is an ECQS heuristic",
    notes: ["Implemented slope 6.67; the ideal value 100/15 (6.6667) would change a CC of 14 from 73.32 to 73.33"],
  },
];

export function definitionFor(name: string): SignalDefinition | undefined {
  return DEFINITION_BY_NAME.get(name);
}

const DEFINITION_BY_NAME: ReadonlyMap<string, SignalDefinition> = new Map(SIGNAL_DEFINITIONS.map((d) => [d.name, d]));

function clamp(value: number): number {
  return Math.min(100, Math.max(0, value));
}

// The normalised score and the value before clamping. The operations are in the same order as the closures this table
// replaced, so results are bit-identical (normaliser-parity.test.ts compares against copies of those closures).
export function normaliseWith(spec: NormaliserSpec, v: number): { unclamped: number; score: number } {
  let unclamped: number;
  switch (spec.kind) {
    case "linearPenalty":
      unclamped = 100 - v * spec.slope;
      break;
    case "gracePenalty":
      unclamped = 100 - Math.max(0, v - spec.grace) * spec.slope;
      break;
    case "identity":
      unclamped = v;
      break;
    case "anyIsZero":
      unclamped = v > 0 ? 0 : 100;
      break;
    case "ratio":
      unclamped = (v / spec.fullAt) * 100;
      break;
  }
  return { unclamped, score: clamp(unclamped) };
}

// The registered operational expression in ECQS-Expr (ecqs-expr.ts), with the variable `v` for the raw value.
// anyIsZero has no conditional in ECQS-Expr, so it is written as 100 - 100*min(1, v), which equals the code for
// whole-number counts (the only values the signal takes).
export function expressionFor(spec: NormaliserSpec): string {
  switch (spec.kind) {
    case "linearPenalty":
      return `clamp(100 - v * ${spec.slope}, 0, 100)`;
    case "gracePenalty":
      return `clamp(100 - max(0, v - ${spec.grace}) * ${spec.slope}, 0, 100)`;
    case "identity":
      return "clamp(v, 0, 100)";
    case "anyIsZero":
      return "100 - 100 * min(1, v)";
    case "ratio":
      return `clamp((v / ${spec.fullAt}) * 100, 0, 100)`;
  }
}
