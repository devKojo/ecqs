import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { contentHash } from "@shared/canonical-json";
import { evaluateExpression, expressionVariables } from "./ecqs-expr";
import {
  AGGREGATE_AIS_METHOD_ID,
  AGGREGATE_COMPONENT_METHOD_ID,
  METHOD_REGISTRY,
  SCORE_METHOD_ID,
  buildMethodRegistry,
  getMethod,
  normalizerMethodId,
} from "./method-registry";
import { SIGNAL_DEFINITIONS } from "./signal-definitions";
import { normaliseMetric } from "./signal-category-map";
import { deriveComponents, weightedTotal } from "./derivation";

const LOCK_PATH = path.resolve(__dirname, "method-registry.lock.json");

interface LockFile {
  methodSetHash: string;
  methods: Record<string, { semver: string; contentHash: string }>;
}

function currentLock(): LockFile {
  return {
    methodSetHash: METHOD_REGISTRY.methodSetHash,
    methods: Object.fromEntries([...METHOD_REGISTRY.methods].sort((a, b) => (a.id < b.id ? -1 : 1)).map((m) => [m.id, { semver: m.semver, contentHash: m.contentHash }])),
  };
}

// Regenerating the lock: UPDATE_METHOD_REGISTRY_LOCK=1 npx vitest run src/modules/scoring/method-registry.test.ts
// It refuses to record a changed method whose version was not bumped, so a formula change cannot slip through as the
// "same" method.
function writeLock(): void {
  const next = currentLock();
  if (existsSync(LOCK_PATH)) {
    const previous = JSON.parse(readFileSync(LOCK_PATH, "utf8")) as LockFile;
    for (const [id, entry] of Object.entries(next.methods)) {
      const before = previous.methods[id];
      if (before && before.contentHash !== entry.contentHash && before.semver === entry.semver) {
        throw new Error(`Method ${id} changed but its semver is still ${entry.semver}. Bump the version in method-registry.ts first.`);
      }
    }
  }
  writeFileSync(LOCK_PATH, `${JSON.stringify(next, null, 2)}\n`, "utf8");
}

const GRID = [0, 0.5, 1, 2, 3, 4.99, 5, 7, 8, 8.01, 10, 10.5, 14, 15, 18, 25, 25.01, 40, 74, 75, 99.5, 100, 150, 1000, -3];
const COUNTS = [0, 1, 2, 3, 7, 25, 1000];

describe("method registry contents", () => {
  it("registers a normaliser for every signal, plus the aggregation and score methods", () => {
    for (const def of SIGNAL_DEFINITIONS) expect(getMethod(normalizerMethodId(def.name)), def.name).toBeDefined();
    expect(getMethod(AGGREGATE_COMPONENT_METHOD_ID)).toBeDefined();
    expect(getMethod(AGGREGATE_AIS_METHOD_ID)).toBeDefined();
    expect(getMethod(SCORE_METHOD_ID)).toBeDefined();
    expect(METHOD_REGISTRY.methods).toHaveLength(SIGNAL_DEFINITIONS.length + 3);
  });

  it("has unique ids, a version and a content hash on every method", () => {
    const ids = METHOD_REGISTRY.methods.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const m of METHOD_REGISTRY.methods) {
      expect(m.semver).toMatch(/^\d+\.\d+\.\d+$/);
      expect(m.contentHash).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(m.operationalExpression.length).toBeGreaterThan(0);
    }
    expect(METHOD_REGISTRY.methodSetHash).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it("records the implemented complexity slope 6.67, flagged as approximated, with the ideal value noted", () => {
    const cc = getMethod(normalizerMethodId("avgCyclomaticComplexity"))!;
    expect(cc.parameters).toEqual({ grace: 10, slope: 6.67 });
    expect(cc.implementationStatus).toBe("APPROXIMATED");
    expect(cc.notes?.join(" ")).toContain("100/15");
  });

  it("states the heuristic nature of the normalisers rather than implying a study backs them", () => {
    for (const def of SIGNAL_DEFINITIONS) {
      expect(["HEURISTIC_ORIGINAL", "SOURCE_ADAPTED"]).toContain(getMethod(normalizerMethodId(def.name))!.derivationClass);
    }
  });

  it("declares exactly the variables each expression reads", () => {
    for (const m of METHOD_REGISTRY.methods) expect([...m.variables].sort(), m.id).toEqual(expressionVariables(m.operationalExpression));
  });

  it("writes every numeric parameter of a normaliser into its expression", () => {
    for (const def of SIGNAL_DEFINITIONS) {
      const m = getMethod(normalizerMethodId(def.name))!;
      for (const value of Object.values(m.parameters)) expect(m.operationalExpression, `${m.id}: ${value}`).toContain(String(value));
    }
  });
});

describe("a registered expression gives the same answer as the code it describes", () => {
  describe.each(SIGNAL_DEFINITIONS.map((d) => d.name))("%s", (name) => {
    it("matches normaliseMetric over a grid of inputs", () => {
      const m = getMethod(normalizerMethodId(name))!;
      // secretsFound is a whole-number count; ECQS-Expr has no conditional, so its expression is only defined there.
      const values = name === "secretsFound" ? COUNTS : GRID;
      for (const v of values) {
        const fromExpression = evaluateExpression(m.operationalExpression, { v });
        expect(fromExpression, `${name}(${v})`).toBeCloseTo(normaliseMetric(name, v)!, 9);
      }
    });
  });

  it("ecqs.aggregate.AIS matches the derivation's Architectural Integrity score", () => {
    const m = getMethod(AGGREGATE_AIS_METHOD_ID)!;
    for (const circularDeps of [0, 1, 2, 11]) {
      for (const godClasses of [0, 1, 3]) {
        for (const aiAntiPatterns of [0, 2, 5]) {
          const derived = deriveComponents([
            { name: "circularDependencyCount", value: circularDeps },
            { name: "godClassCandidates", value: godClasses },
            { name: "aiAntiPatternCount", value: aiAntiPatterns },
          ]).componentScores.architecturalIntegrity;
          expect(evaluateExpression(m.operationalExpression, { circularDeps, godClasses, aiAntiPatterns })).toBeCloseTo(derived, 9);
        }
      }
    }
  });

  it("ecqs.score.ECQS matches the weighted total", () => {
    const m = getMethod(SCORE_METHOD_ID)!;
    const components = { maintainability: 76.6667, architecturalIntegrity: 82, security: 91.6667, testing: 80, documentation: 50, performance: 73.32 };
    const weights = { ms: 0.25, ais: 0.2, ss: 0.2, ts: 0.15, ds: 0.1, ps: 0.1 };
    const vars = {
      C_ms: components.maintainability, C_ais: components.architecturalIntegrity, C_ss: components.security, C_ts: components.testing, C_ds: components.documentation, C_ps: components.performance,
      w_ms: weights.ms, w_ais: weights.ais, w_ss: weights.ss, w_ts: weights.ts, w_ds: weights.ds, w_ps: weights.ps,
    };
    expect(evaluateExpression(m.operationalExpression, vars)).toBeCloseTo(weightedTotal(components, weights), 9);
  });

  it("ecqs.aggregate.component is the mean of the component's signal scores", () => {
    const m = getMethod(AGGREGATE_COMPONENT_METHOD_ID)!;
    const security = deriveComponents([
      { name: "secretsFound", value: 0 },
      { name: "owaspFindingsCount", value: 1 },
      { name: "apiHazardPenalty", value: 0 },
    ]).componentScores.security;
    expect(evaluateExpression(m.operationalExpression, { s1: 100, s2: 80, sN: 100 })).toBeCloseTo(security, 9);
  });
});

describe("content-derived identity", () => {
  it("is deterministic: building the registry twice gives the same hashes", () => {
    const again = buildMethodRegistry();
    expect(again.methodSetHash).toBe(METHOD_REGISTRY.methodSetHash);
    expect(again.methods.map((m) => m.contentHash)).toEqual(METHOD_REGISTRY.methods.map((m) => m.contentHash));
  });

  it("changes a method's hash when any part of its definition changes", () => {
    const { contentHash: original, ...definition } = getMethod(normalizerMethodId("eslintErrorDensity"))!;
    expect(contentHash(definition)).toBe(original);
    expect(contentHash({ ...definition, parameters: { slope: Number(definition.parameters.slope) + 1 } })).not.toBe(original);
    expect(contentHash({ ...definition, operationalExpression: `${definition.operationalExpression} + 1` })).not.toBe(original);
    expect(contentHash({ ...definition, semver: "1.1.1" })).not.toBe(original);
  });

  it("does not depend on key order", () => {
    expect(contentHash({ a: 1, b: { c: 2, d: [1, 2] } })).toBe(contentHash({ b: { d: [1, 2], c: 2 }, a: 1 }));
  });
});

describe("method registry lock (a changed formula needs a version bump and a regenerated lock)", () => {
  if (process.env.UPDATE_METHOD_REGISTRY_LOCK === "1") {
    it("regenerates the lock file", () => {
      writeLock();
      expect(existsSync(LOCK_PATH)).toBe(true);
    });
    return;
  }

  it("matches the committed method-registry.lock.json", () => {
    expect(existsSync(LOCK_PATH), "method-registry.lock.json is missing; regenerate it with UPDATE_METHOD_REGISTRY_LOCK=1").toBe(true);
    const lock = JSON.parse(readFileSync(LOCK_PATH, "utf8")) as LockFile;
    const current = currentLock();
    const changed = Object.keys({ ...lock.methods, ...current.methods }).filter((id) => JSON.stringify(lock.methods[id]) !== JSON.stringify(current.methods[id]));
    expect(
      changed,
      `Methods changed since the lock was written: ${changed.join(", ")}. If this is intentional, bump the method's semver in method-registry.ts, ` +
        "bump METRIC_VERSION or WORKSPACE_METRIC_VERSION in shared/pipeline-versions.ts, then run: " +
        "UPDATE_METHOD_REGISTRY_LOCK=1 npx vitest run src/modules/scoring/method-registry.test.ts"
    ).toEqual([]);
    expect(lock.methodSetHash).toBe(current.methodSetHash);
  });
});
