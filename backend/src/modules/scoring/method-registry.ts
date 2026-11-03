import { contentHash } from "@shared/canonical-json";
import { SIGNAL_DEFINITIONS, expressionFor, type DerivationClass, type NormaliserSpec } from "./signal-definitions";

// The method registry (traceability spec 6.4 and 7): every formula ECQS applies, described once, with an identity
// derived from its content. A trace event refers to a method by id and content hash, so a later change to a threshold
// can never be mistaken for the version a historical evaluation used.
//
// The registry is generated from the same data the scoring code runs (signal-definitions.ts for the normalisers), so it
// cannot describe a formula the code does not apply. method-registry.lock.json records the committed hashes and
// method-registry.test.ts fails when a method changes without its version being bumped and the lock regenerated.

export type MethodKind = "normalizer" | "aggregation" | "score";
export type ImplementationStatus = "IMPLEMENTED" | "APPROXIMATED";

export interface MethodDefinition {
  id: string;
  /** Human-readable version. Bump it whenever the definition (and so the content hash) changes. */
  semver: string;
  kind: MethodKind;
  component?: string;
  /** Machine-evaluable formula in ECQS-Expr (ecqs-expr.ts). */
  operationalExpression: string;
  /** Constants and thresholds the expression depends on, recorded as the literals actually implemented. */
  parameters: Record<string, number | string>;
  /** The variables the expression reads. */
  variables: string[];
  unit?: string;
  derivationClass: DerivationClass;
  implementationStatus: ImplementationStatus;
  documentedBasis?: string;
  notes?: string[];
}

export interface RegisteredMethod extends MethodDefinition {
  /** sha256 of the canonical JSON of the definition above. */
  contentHash: string;
}

export interface MethodRegistry {
  methods: RegisteredMethod[];
  /** Hash over every method's id, version and content hash: identifies the whole formula set a score was computed under. */
  methodSetHash: string;
}

// Formulas as they stood at METRIC_VERSION 1.1.0 (shared/pipeline-versions.ts); unchanged since, so they share it.
const BASELINE_SEMVER = "1.1.0";

export const normalizerMethodId = (signalName: string): string => `ecqs.normalize.${signalName}`;
export const AGGREGATE_COMPONENT_METHOD_ID = "ecqs.aggregate.component";
export const AGGREGATE_AIS_METHOD_ID = "ecqs.aggregate.AIS";
export const SCORE_METHOD_ID = "ecqs.score.ECQS";

function parametersOf(spec: NormaliserSpec): Record<string, number | string> {
  switch (spec.kind) {
    case "linearPenalty":
      return { slope: spec.slope };
    case "gracePenalty":
      return { grace: spec.grace, slope: spec.slope };
    case "ratio":
      return { fullAt: spec.fullAt };
    case "identity":
    case "anyIsZero":
      return {};
  }
}

function normalizerDefinitions(): MethodDefinition[] {
  return SIGNAL_DEFINITIONS.map((def) => ({
    id: normalizerMethodId(def.name),
    semver: BASELINE_SEMVER,
    kind: "normalizer" as const,
    component: def.component,
    operationalExpression: expressionFor(def.normaliser),
    parameters: parametersOf(def.normaliser),
    variables: ["v"],
    unit: def.unit,
    derivationClass: def.derivationClass,
    implementationStatus: def.name === "avgCyclomaticComplexity" ? ("APPROXIMATED" as const) : ("IMPLEMENTED" as const),
    documentedBasis: def.documentedBasis,
    notes: def.notes,
  }));
}

const COMPONENT_NAMES = ["ms", "ais", "ss", "ts", "ds", "ps"] as const;

function structuralDefinitions(): MethodDefinition[] {
  return [
    {
      id: AGGREGATE_COMPONENT_METHOD_ID,
      semver: BASELINE_SEMVER,
      kind: "aggregation",
      operationalExpression: "mean(s1, s2, sN)",
      parameters: { emptyDefault: 70 },
      variables: ["s1", "s2", "sN"],
      derivationClass: "HEURISTIC_ORIGINAL",
      implementationStatus: "IMPLEMENTED",
      notes: [
        "Applies to Maintainability, Security, Testing, Documentation and Performance: the unweighted mean of the component's scored signals",
        "A component with no scored signal takes the neutral default of 70 and is reported as DEFAULTED",
      ],
    },
    {
      id: AGGREGATE_AIS_METHOD_ID,
      semver: BASELINE_SEMVER,
      kind: "aggregation",
      component: "architecturalIntegrity",
      operationalExpression: "clamp(100 - (circularDeps * 10 + godClasses * 15 + aiAntiPatterns * 8), 0, 100)",
      parameters: { circularDependencyPenalty: 10, godClassPenalty: 15, aiAntiPatternPenalty: 8 },
      variables: ["aiAntiPatterns", "circularDeps", "godClasses"],
      derivationClass: "HEURISTIC_ORIGINAL",
      implementationStatus: "APPROXIMATED",
      documentedBasis: "Fowler 2018 (qualitative); the penalties are not empirical",
      notes: ["The specification's layer-violation term is always 0 because no layer map is collected", "With no architecture counts the component is 100 and is reported as DEFAULTED"],
    },
    {
      id: SCORE_METHOD_ID,
      semver: BASELINE_SEMVER,
      kind: "score",
      operationalExpression: COMPONENT_NAMES.map((c) => `w_${c} * C_${c}`).join(" + "),
      parameters: {},
      variables: COMPONENT_NAMES.flatMap((c) => [`C_${c}`, `w_${c}`]).sort(),
      derivationClass: "SOURCE_ADAPTED",
      implementationStatus: "IMPLEMENTED",
      documentedBasis: "Weighted sum model (Keeney and Raiffa 1976)",
      notes: ["The weights come from the resolved weight profile and are recorded on each evaluation", "The total is not clamped"],
    },
  ];
}

export function buildMethodRegistry(): MethodRegistry {
  const definitions = [...normalizerDefinitions(), ...structuralDefinitions()];
  const methods: RegisteredMethod[] = definitions.map((definition) => ({ ...definition, contentHash: contentHash(definition) }));
  const ids = new Set(methods.map((m) => m.id));
  if (ids.size !== methods.length) throw new Error("method-registry: duplicate method id");
  const methodSetHash = contentHash([...methods].sort((a, b) => (a.id < b.id ? -1 : 1)).map((m) => ({ id: m.id, semver: m.semver, contentHash: m.contentHash })));
  return { methods, methodSetHash };
}

export const METHOD_REGISTRY: MethodRegistry = buildMethodRegistry();

const BY_ID: ReadonlyMap<string, RegisteredMethod> = new Map(METHOD_REGISTRY.methods.map((m) => [m.id, m]));

export function getMethod(id: string): RegisteredMethod | undefined {
  return BY_ID.get(id);
}
