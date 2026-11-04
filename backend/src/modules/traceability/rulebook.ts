import { contentHash } from "@shared/canonical-json";
import type { TraceRuleRecord } from "./workspace-trace.types";

// Every deterministic rule the Trace can report (traceability spec 5). A definition is the statement, formula,
// version and implementation path; a run stores the definitions of the rules that applied to it, so a saved trace shows
// the rules as they were when it ran and the header's rulebook hash covers them.
//
// Rule ids follow the spec's table. Formulas here are the ones the scoring code runs: the normaliser formulas come from
// the method registry at build time (trace-builder.ts), and the rest are written once, here.

export const RULE_VERSION = "1.1.0";

export interface RuleDefinition {
  id: string;
  group: string;
  statement: string;
  formula?: string;
  path: string;
}

const SIG = "infrastructure/signals/";
const SEC = "infrastructure/security/";
const SC = "modules/scoring/";

export const RULE_DEFINITIONS: readonly RuleDefinition[] = [
  { id: "src.hash", group: "SOURCE", statement: "raw and canonical hashes", path: "modules/traceability/trace-builder.ts" },
  { id: "src.lang", group: "SOURCE", statement: "language chosen by the user, or detected from the extension and markers", path: "frontend/app/utils/detect-language.ts" },
  { id: "src.size", group: "SOURCE", statement: "200,000-character limit", path: "modules/workspace/workspace.types.ts" },
  { id: "syn.parse", group: "SYNTAX", statement: "any tree-sitter ERROR or MISSING node becomes a syntax-error finding", path: "infrastructure/static-analysis/syntax-check.ts" },
  { id: "es.rules", group: "ESLINT", statement: "12 core rules, severity 2 = error, 1 = warning; JavaScript and TypeScript only", path: "infrastructure/static-analysis/eslint-analyzer.ts" },
  { id: "es.density", group: "ESLINT", statement: "findings per 100 lines of code", formula: "100 × findings / max(LOC, 100)", path: "modules/workspace/workspace.service.ts" },
  { id: "cc.count", group: "COMPLEXITY", statement: "CC(f) = 1 + branches + short-circuits; nested functions scored separately", formula: "CC(f) = 1 + branches + short-circuits", path: SIG + "complexity-signals.ts" },
  { id: "cc.mean", group: "COMPLEXITY", statement: "mean of CC over all functions", formula: "Σ CC / n", path: SIG + "complexity-signals.ts" },
  { id: "cc.flag", group: "COMPLEXITY", statement: "flag if CC > 15 · shown, not scored", path: SIG + "complexity-signals.ts" },
  { id: "len.count", group: "FUNCTION LENGTH", statement: "physical lines per function, blanks and comments included", path: SIG + "maintainability-signals.ts" },
  { id: "len.mean", group: "FUNCTION LENGTH", statement: "mean of function lengths", formula: "Σ length / n", path: SIG + "maintainability-signals.ts" },
  { id: "dup.window", group: "DUPLICATION", statement: "k = 8 tokens · identifiers → ID · literals → LIT · SHA-1 per window", path: SIG + "maintainability-signals.ts" },
  { id: "dup.percent", group: "DUPLICATION", statement: "100 × repeated windows / all windows", formula: "100 × repeated / all", path: SIG + "maintainability-signals.ts" },
  { id: "doc.ratio", group: "DOCUMENTATION", statement: "documented functions and classes / all × 100, and 100 if there are none", formula: "100 × documented / all", path: SIG + "documentation-signals.ts" },
  { id: "sec.format", group: "SECRETS", statement: "AWS key, JWT and PEM formats", path: SIG + "security-signals.ts" },
  { id: "sec.name", group: "SECRETS", statement: "string literal assigned to a credential-named variable or key", path: SIG + "security-signals.ts" },
  { id: "sec.test", group: "SECRETS", statement: "flag if length ≥ 20 and H ≥ 4.0 bits/char · string literals only", formula: "H(s) = −Σ p(x)·log₂ p(x)", path: SIG + "security-signals.ts" },
  { id: "owasp.a01", group: "OWASP PATTERNS", statement: "path traversal · CWE 22", path: SEC + "owasp-patterns.ts" },
  { id: "owasp.a03", group: "OWASP PATTERNS", statement: "SQL, XSS and command injection · CWE 89, 79, 78", path: SEC + "owasp-patterns.ts" },
  { id: "owasp.a07", group: "OWASP PATTERNS", statement: "hard-coded credentials · CWE 798", path: SEC + "owasp-patterns.ts" },
  { id: "owasp.a08", group: "OWASP PATTERNS", statement: "unsafe deserialisation · CWE 502", path: SEC + "owasp-patterns.ts" },
  { id: "owasp.a10", group: "OWASP PATTERNS", statement: "SSRF · CWE 918", path: SEC + "owasp-patterns.ts" },
  { id: "hz.exclude", group: "API HAZARDS", statement: "patterns OWASP already reports are skipped", path: SEC + "api-hazards.ts" },
  { id: "hz.penalty", group: "API HAZARDS", statement: "critical 25 · high 15 · medium 8 · low 3, summed and capped at 100", formula: "min(100, Σ w)", path: SEC + "api-hazards.ts" },
  { id: "dep.manifest", group: "DEPENDENCIES", statement: "a dependency manifest is present in the input", path: SEC + "osv-client.ts" },
  { id: "dep.osv", group: "DEPENDENCIES", statement: "one OSV.dev query per package and version", path: SEC + "osv-client.ts" },
  { id: "agg.mean", group: "AGGREGATION", statement: "component = mean of its measured signal scores", formula: "mean(s1, s2, sN)", path: SC + "derivation.ts" },
  { id: "agg.default", group: "AGGREGATION", statement: "no measured signal → fixed 70 · Architecture fixed 100 in the Workspace", path: SC + "derivation.ts" },
  { id: "wt.sum", group: "WEIGHTING", statement: "weights total 100%", path: SC + "derivation.ts" },
  { id: "wt.total", group: "WEIGHTING", statement: "Σ wᵢ·Cᵢ", formula: "Σ wᵢ·Cᵢ", path: SC + "derivation.ts" },
  { id: "wt.band", group: "WEIGHTING", statement: "85 Excellent · 70 Good · 50 Fair · otherwise Needs attention", path: "modules/workspace/workspace.service.ts" },
  { id: "sbx.network", group: "SANDBOX", statement: "network disabled for snippet execution", path: "infrastructure/sandbox/docker-sandbox.ts" },
  { id: "sbx.limits", group: "SANDBOX", statement: "memory, CPU and process limits", path: "infrastructure/sandbox/docker-sandbox.ts" },
  { id: "sbx.timeout", group: "SANDBOX", statement: "timeout, with a hang guard added", path: "infrastructure/sandbox/docker-sandbox.ts" },
  { id: "run.exit", group: "RUN", statement: "exit code 0 passes", path: "infrastructure/sandbox/docker-sandbox.ts" },
  { id: "run.timeout", group: "RUN", statement: "exit 124 or 137 means timed out", path: "infrastructure/sandbox/docker-sandbox.ts" },
  { id: "run.output", group: "RUN", statement: "output is cut at the output cap", path: "infrastructure/sandbox/docker-sandbox.ts" },
  { id: "ref.truncate", group: "INPUT", statement: "only the first 6,000 characters are sent to the model", path: "infrastructure/ai/code-review-chain.ts" },
  { id: "ref.model", group: "MODEL", statement: "language model call · not recomputed", path: "infrastructure/ai/code-review-chain.ts" },
  { id: "ref.schema", group: "MODEL", statement: "output matches the schema, at most 10 suggestions", path: "infrastructure/ai/code-review-chain.ts" },
  { id: "ref.match", group: "LOCATE", statement: "the quoted text is found in the source: exact first, then ignoring indentation", path: "modules/traceability/locate.ts" },
  { id: "cmp.weights", group: "COMPARE", statement: "both sides scored with the same weights", path: "modules/workspace/workspace.service.ts" },
  { id: "cmp.signals", group: "COMPARE", statement: "both sides measured the same signals", path: "modules/workspace/workspace.service.ts" },
  { id: "cmp.input", group: "COMPARE", statement: "the model sees the first 6,000 characters of each source", path: "infrastructure/ai/code-review-chain.ts" },
  { id: "cmp.winner", group: "COMPARE", statement: "the winner is the higher ECQS score, not the model's verdict", path: "modules/workspace/workspace.service.ts" },
];

const BY_ID = new Map(RULE_DEFINITIONS.map((r) => [r.id, r]));

export function definitionOf(id: string): RuleDefinition {
  const def = BY_ID.get(id);
  if (!def) throw new Error(`rulebook: unknown rule id ${id}`);
  return def;
}

export interface RuleUse {
  id: string;
  /** Replaces the stored statement or formula for rules built from the method registry or a hazard rule. */
  statement?: string;
  formula?: string;
  path?: string;
  group?: string;
  evaluated: number | null;
  fired: number;
  applied?: boolean;
  decision?: TraceRuleRecord["decision"];
  hidden?: number;
  listHash?: string;
  note?: string;
}

// Turns a use of a rule into its stored record. The hash covers the definition, not the counts, so two runs that
// applied the same rule share its hash.
export function recordRule(use: RuleUse): TraceRuleRecord {
  const base = BY_ID.get(use.id);
  const def = {
    id: use.id,
    group: use.group ?? base?.group ?? "OTHER",
    statement: use.statement ?? base?.statement ?? use.id,
    formula: use.formula ?? base?.formula,
    version: RULE_VERSION,
    path: use.path ?? base?.path ?? "",
  };
  return {
    ...def,
    hash: contentHash(def),
    evaluated: use.evaluated,
    fired: use.fired,
    applied: use.applied ?? true,
    decision: use.decision ?? (use.fired > 0 ? "flag" : "ok"),
    ...(use.hidden !== undefined ? { hidden: use.hidden } : {}),
    ...(use.listHash ? { listHash: use.listHash } : {}),
    ...(use.note ? { note: use.note } : {}),
  };
}

export function rulebookHash(rules: TraceRuleRecord[]): string {
  return contentHash(rules.map((r) => ({ id: r.id, group: r.group, statement: r.statement, formula: r.formula, version: r.version, path: r.path })).sort((a, b) => (a.id < b.id ? -1 : 1)));
}
