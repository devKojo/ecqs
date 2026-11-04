import { createHash } from "node:crypto";
import { canonicalJson, contentHash } from "@shared/canonical-json";
import { API_HAZARD_RULES } from "@infra/security/api-hazard-rules";
import { SEVERITY_PENALTY } from "@infra/security/api-hazards";
import { isStaticAnalysisLanguageSupported } from "@infra/static-analysis/eslint-analyzer";
import { SNIPPET_SANDBOX_LIMITS } from "@infra/sandbox/docker-sandbox";
import { MAX_AI_SNIPPET_CHARS, MAX_SNIPPET_SUGGESTIONS, SNIPPET_REFACTOR_SYSTEM_PROMPT, llmModelName } from "@infra/ai/code-review-chain";
import type { TraceEvidence } from "@infra/signals/trace-evidence";
import { HIGH_ENTROPY_MIN_LENGTH, HIGH_ENTROPY_THRESHOLD } from "@infra/signals/security-signals";
import type { EvaluationDerivation, SignalDerivation } from "@modules/scoring/derivation";
import { getMethod } from "@modules/scoring/method-registry";
import type { StaticAnalysisWithSignalsResult, DynamicAnalysisResult } from "@modules/workspace/workspace.service";
import { DIMENSION_MAPPINGS, ISO_MAPPING_VERSION } from "@modules/scoring/quality-model/signal-map";
import { findSub, ISO_25010_2011 } from "@modules/scoring/quality-model/iso25010-model";
import type { IsoCoverage } from "@modules/scoring/quality-model/coverage";
import { chainEvents, shortHash } from "./trace-chain";
import type { ComponentKey } from "@modules/scoring/derivation";
import { locateSnippet } from "./locate";
import { recordRule, rulebookHash, type RuleUse } from "./rulebook";
import { verifyTrace } from "./trace-verify";
import { TRACE_SCHEMA, type Trace, type TraceDecision, type TraceEvent, type TraceGlyph, type TraceKind, type TraceNode, type TraceRuleRecord, type TraceSourceFacts } from "./workspace-trace.types";

// Builds the Trace document from what a run already computed (traceability spec 3 to 7). Every number in it comes from
// the run's own derivation, evidence or result, never from a second calculation, and every line says what was measured:
// a detector that could not look is a failure, not a clean result.

const MAX_SOURCE_CHARS = 200_000;
const SHOWN_FIRED_CAP = 25;
const NEAREST_SHOWN = 3;
const CC_THRESHOLD = 15;

// ---------- formatting ----------

const num = (x: number): string => String(Number(x.toFixed(2)));
const one = (x: number): string => x.toFixed(1);
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

// Puts the real numbers into a registered expression: `clamp(100 - 10 * v, 0, 100)` with v = 6 becomes
// `clamp(100 − 10×6, 0, 100)`.
function substitute(expression: string, vars: Record<string, number>): string {
  let out = expression;
  for (const [name, value] of Object.entries(vars)) out = out.replace(new RegExp(`\\b${name}\\b`, "g"), value < 0 ? `(${num(value)})` : num(value));
  return out.replace(/ - /g, " − ").replace(/ \* /g, "×").replace(/ \/ /g, " / ");
}

// ---------- node constructors ----------

const check = (g: TraceGlyph, n: string, d: string, k: TraceNode[] = [], extra: Partial<TraceNode> = {}): TraceNode => ({ t: "check", g, n, d, ...(k.length ? { k } : {}), ...(g === "fail" ? { open: true } : {}), ...extra });
const ruleNode = (g: TraceGlyph, n: string, d: string, k: TraceNode[] = [], extra: Partial<TraceNode> = {}): TraceNode => ({ t: "rule", g, n, d, ...(k.length ? { k } : {}), ...extra });
const inst = (n: string, d: string, dec: TraceDecision): TraceNode => ({ t: "inst", n, d, dec });
const more = (n: number, d: string, dec: TraceDecision): TraceNode => ({ t: "more", g: "dim", n: `${n} more`, d, dec });
const via = (d: string): TraceNode => ({ t: "via", d });
const cont = (d: string, g?: TraceGlyph): TraceNode => ({ t: "cont", d, ...(g ? { g } : {}) });

function stage(name: string, d: string, checks: TraceNode[]): TraceNode {
  const counted = checks.filter((c) => c.t === "check");
  const f = counted.filter((c) => c.g === "fail").length;
  const p = counted.filter((c) => c.g === "pass").length;
  return { t: "stage", g: f > 0 ? "fail" : "pass", n: name, d, k: checks, ...(f > 0 ? { open: true } : {}), cnt: { p, f } };
}

// Rules a run applied, collected as the log is built so the rulebook view and the stored definitions match the lines.
class RuleBook {
  private readonly rules = new Map<string, TraceRuleRecord>();
  use(use: RuleUse): void {
    this.rules.set(use.id, recordRule(use));
  }
  list(): TraceRuleRecord[] {
    return [...this.rules.values()];
  }
}

function evalText(evaluated: number | null, fired: number): string {
  return evaluated === null ? `${fired} fired` : `${evaluated} evaluated${fired ? ` · ${fired} fired` : ""}`;
}

// How much of a rule's cases to draw (spec 5): every case that fired (up to a cap), plus the cases nearest to the
// threshold, with the rest counted on one line. Shown plus hidden always equals the number evaluated, and the full list
// is hashed so what was not drawn is still on record.
function pick<T>(items: T[], opts: { fired: (t: T) => boolean; distance: (t: T) => number; node: (t: T, fired: boolean) => TraceNode; unit: string }) {
  const firedItems = items.filter(opts.fired);
  const quiet = items.filter((t) => !opts.fired(t)).sort((a, b) => opts.distance(a) - opts.distance(b));
  const shownFired = firedItems.slice(0, SHOWN_FIRED_CAP);
  const shownQuiet = quiet.slice(0, NEAREST_SHOWN);
  const nodes = [...shownFired.map((t) => opts.node(t, true)), ...shownQuiet.map((t) => opts.node(t, false))];
  const hidden = items.length - shownFired.length - shownQuiet.length;
  const hiddenFired = firedItems.length - shownFired.length;
  if (hidden > 0) nodes.push(more(hidden, opts.unit, hiddenFired > 0 ? "flag" : "ok"));
  return { nodes, hidden, listHash: contentHash(items) };
}

// ---------- source ----------

export interface TraceSourceInput {
  filename: string;
  language: string;
  code: string;
}

// Line endings are normalised before the canonical hash so the same text pasted on two systems hashes the same.
export function sourceFacts(source: TraceSourceInput): TraceSourceFacts {
  const canonical = source.code.replace(/\r\n?/g, "\n");
  return {
    filename: source.filename,
    language: source.language,
    lines: source.code.split("\n").length,
    bytes: Buffer.byteLength(source.code, "utf8"),
    rawHash: `sha256:${createHash("sha256").update(source.code, "utf8").digest("hex")}`,
    canonicalHash: `sha256:${createHash("sha256").update(canonical, "utf8").digest("hex")}`,
  };
}

function sourceStage(facts: TraceSourceFacts, code: string, rules: RuleBook): TraceNode {
  const chars = code.length;
  rules.use({ id: "src.lang", evaluated: 1, fired: 0 });
  rules.use({ id: "src.size", evaluated: 1, fired: 0 });
  rules.use({ id: "src.hash", evaluated: 1, fired: 0 });
  return stage("SOURCE", `${facts.language} · ${shortHash(facts.rawHash)}`, [
    check("pass", "captured", `${plural(facts.lines, "line")} · ${(facts.bytes / 1024).toFixed(1)} KB`, [
      ruleNode("pass", "src.lang", `analysed as ${facts.language}`),
      ruleNode("pass", "src.size", `${chars.toLocaleString("en-US")} ≤ ${MAX_SOURCE_CHARS.toLocaleString("en-US")} characters`, [], { dec: "ok" }),
      ruleNode("pass", "src.hash", `raw ${shortHash(facts.rawHash)} · canonical ${shortHash(facts.canonicalHash)}`),
    ]),
  ]);
}

// ---------- static: ANALYSE ----------

const OWASP_RULE_BY_CODE: Record<string, string> = { A01: "owasp.a01", A03: "owasp.a03", A07: "owasp.a07", A08: "owasp.a08", A10: "owasp.a10" };
const OWASP_CODES = Object.keys(OWASP_RULE_BY_CODE);

function analyseStage(result: StaticAnalysisWithSignalsResult, evidence: TraceEvidence, language: string, rules: RuleBook): TraceNode {
  const audit = result.ecqs.audit!;
  const coverage = audit.detectorCoverage;
  const checks: TraceNode[] = [];

  // syntax
  const syntax = result.findings.filter((f) => f.ruleId === "syntax-error" || f.ruleId === null);
  rules.use({ id: "syn.parse", evaluated: 1, fired: syntax.length });
  checks.push(
    check(
      "pass",
      "syntax",
      syntax.length ? `${plural(syntax.length, "syntax error")}` : "parses cleanly",
      [
        ruleNode(
          "pass",
          "syn.parse",
          "tree-sitter ERROR or MISSING node, or an ESLint parser error",
          syntax.slice(0, SHOWN_FIRED_CAP).map((f) => inst(`L${f.line}`, "syntax error", "flag")),
          { right: `${plural(syntax.length, "error")}`, dec: syntax.length ? "flag" : "ok" }
        ),
      ],
      { dec: syntax.length ? "flag" : undefined }
    )
  );

  // eslint
  if (!isStaticAnalysisLanguageSupported(language)) {
    rules.use({ id: "es.rules", evaluated: 0, fired: 0, applied: false, decision: "none", note: `no rules for ${language}` });
    checks.push(check("fail", "eslint", `no rules for ${language}`, [ruleNode("fail", "es.rules", `12 core rules not applied · no rules for ${language}`, [], { right: "not applied", dec: "none" })]));
  } else {
    const lint = result.findings.filter((f) => f.ruleId && f.ruleId !== "syntax-error");
    const distinct = new Set(lint.map((f) => f.ruleId)).size;
    rules.use({ id: "es.rules", evaluated: 12, fired: distinct });
    const shown = pick(lint, { fired: () => true, distance: () => 0, node: (f) => inst(`L${f.line}`, `${f.ruleId} · ${f.severity}`, "flag"), unit: "more findings" });
    checks.push(
      check("pass", "eslint", `${plural(lint.length, "finding")}`, [ruleNode("pass", "es.rules", "12 core rules, severity 2 = error, 1 = warning", shown.nodes, { right: evalText(12, distinct), dec: distinct ? "flag" : "ok" })], { dec: lint.length ? "flag" : undefined })
    );
  }

  // secrets
  if (coverage.secrets === "UNSUPPORTED") {
    checks.push(check("fail", "secrets", `no detector for ${language}`, [ruleNode("fail", "sec.test", `not measured · no secret rules for ${language}`, [], { right: "not applied", dec: "none" })]));
  } else {
    const s = evidence.secrets;
    const flagged = s.literals.filter((l) => l.flagged).length;
    const total = s.formatMatches.length + s.nameMatches.length + flagged;
    rules.use({ id: "sec.format", evaluated: s.literalsScanned, fired: s.formatMatches.length });
    rules.use({ id: "sec.name", evaluated: s.literalsScanned, fired: s.nameMatches.length });
    const shown = pick(s.literals, {
      fired: (l) => l.flagged,
      distance: (l) => Math.abs(l.entropy - HIGH_ENTROPY_THRESHOLD),
      node: (l, fired) => inst(`L${String(l.line).padStart(3, "0")}`, `len ${l.length} · H ${l.entropy.toFixed(2)} ${fired ? "≥" : "<"} ${HIGH_ENTROPY_THRESHOLD.toFixed(1)}`, fired ? "flag" : "ok"),
      unit: `H < ${HIGH_ENTROPY_THRESHOLD.toFixed(1)}`,
    });
    rules.use({ id: "sec.test", evaluated: s.literals.length, fired: flagged, hidden: shown.hidden, listHash: shown.listHash });
    checks.push(
      check(
        "pass",
        "secrets",
        `${total} found · ${flagged} of ${s.literals.length} long literals flagged`,
        [
          ruleNode("pass", "sec.format", "AWS key, JWT and PEM formats", s.formatMatches.slice(0, SHOWN_FIRED_CAP).map((m) => inst(`L${m.line}`, m.kind, "flag")), { right: evalText(s.literalsScanned, s.formatMatches.length), dec: s.formatMatches.length ? "flag" : "ok" }),
          ruleNode("pass", "sec.name", "credential-named assignments", s.nameMatches.slice(0, SHOWN_FIRED_CAP).map((m) => inst(`L${m.line}`, "credential-named assignment", "flag")), { right: evalText(s.literalsScanned, s.nameMatches.length), dec: s.nameMatches.length ? "flag" : "ok" }),
          ruleNode("pass", "sec.test", `flag if length ≥ ${HIGH_ENTROPY_MIN_LENGTH} and H ≥ ${HIGH_ENTROPY_THRESHOLD.toFixed(1)} bits/char`, shown.nodes, { right: evalText(s.literals.length, flagged), dec: flagged ? "flag" : "ok" }),
        ],
        { dec: total ? "flag" : undefined, open: total > 0 }
      )
    );
  }

  // owasp
  if (coverage.owaspPatterns === "UNSUPPORTED") {
    checks.push(check("fail", "owasp", `no rules for ${language}`, [ruleNode("fail", "owasp.*", `not measured · no OWASP rules for ${language}`, [], { right: "not applied", dec: "none" })]));
  } else {
    const byCode = new Map<string, typeof result.security.owaspFindings>();
    for (const f of result.security.owaspFindings) {
      const code = f.owaspCategory.slice(0, 3);
      byCode.set(code, [...(byCode.get(code) ?? []), f]);
    }
    const kids: TraceNode[] = [];
    for (const code of OWASP_CODES) {
      const found = byCode.get(code);
      if (!found) continue;
      const id = OWASP_RULE_BY_CODE[code]!;
      rules.use({ id, evaluated: null, fired: found.length });
      kids.push(ruleNode("pass", id, rules.list().find((r) => r.id === id)!.statement, found.slice(0, SHOWN_FIRED_CAP).map((f) => inst(`L${f.line}`, `${f.cweId} · ${f.owaspCategory.replace(/^A\d+:2021 - /, "")}`, "flag")), { right: evalText(null, found.length), dec: "flag" }));
    }
    const quiet = OWASP_CODES.filter((c) => !byCode.has(c));
    if (quiet.length) kids.push(more(quiet.length, `categories ${quiet.join(", ")} · 0 fired`, "ok"));
    const count = result.security.owaspFindings.length;
    checks.push(check("pass", "owasp", `${plural(count, "finding")}`, kids, { dec: count ? "flag" : undefined, open: count > 0 }));
  }

  // api hazards
  if (coverage.apiHazards === "UNSUPPORTED") {
    checks.push(check("fail", "api hazards", `no rules for ${language}`, [ruleNode("fail", "hz.*", `not measured · no API hazard rules for ${language}`, [], { right: "not applied", dec: "none" })]));
  } else {
    const hazards = result.security.apiHazards;
    const byRule = new Map<string, typeof hazards>();
    for (const h of hazards) byRule.set(h.ruleId, [...(byRule.get(h.ruleId) ?? []), h]);
    const applicable = API_HAZARD_RULES.filter((r) => r.languages.includes(language.toLowerCase() as never));
    const kids: TraceNode[] = [];
    for (const [ruleId, found] of byRule) {
      const def = API_HAZARD_RULES.find((r) => r.id === ruleId);
      const id = `hz.${ruleId}`;
      rules.use({ id, group: "API HAZARDS", statement: def ? `${def.title} · ${def.severity} +${SEVERITY_PENALTY[def.severity]}` : ruleId, path: "infrastructure/security/api-hazard-rules.ts", evaluated: null, fired: found.length });
      kids.push(
        ruleNode("pass", id, def ? `${def.title} · ${def.category} · ${def.severity} +${SEVERITY_PENALTY[def.severity]}` : ruleId, found.slice(0, SHOWN_FIRED_CAP).map((h) => inst(`L${h.line}`, `${h.severity} +${SEVERITY_PENALTY[h.severity]}`, "flag")), { right: evalText(null, found.length), dec: "flag" })
      );
    }
    const penalty = Math.min(100, hazards.reduce((s, h) => s + SEVERITY_PENALTY[h.severity], 0));
    rules.use({ id: "hz.penalty", evaluated: 1, fired: 0 });
    kids.push(ruleNode("pass", "hz.penalty", hazards.length ? `min(100, ${hazards.map((h) => SEVERITY_PENALTY[h.severity]).slice(0, 12).join(" + ")}${hazards.length > 12 ? " + …" : ""}) = ${penalty}` : "min(100, 0) = 0"));
    const quietRules = applicable.length - byRule.size;
    if (quietRules > 0) kids.push(more(quietRules, `${language} rules · 0 fired`, "ok"));
    checks.push(check("pass", "api hazards", `${plural(hazards.length, "finding")} · penalty ${penalty}`, kids, { dec: hazards.length ? "flag" : undefined, open: hazards.length > 0 }));
  }

  // dependencies
  const dep = audit.dependencyChecks;
  const vulnerable = result.security.dependencyVulnerabilities.filter((p) => p.vulnerabilities.length > 0);
  if (dep.status === "NOT_APPLICABLE") {
    rules.use({ id: "dep.manifest", evaluated: 1, fired: 0 });
    rules.use({ id: "dep.osv", evaluated: 0, fired: 0, applied: false, decision: "ignore", note: dep.reason });
    checks.push(check("dim", "dependencies", "not applicable · no manifest", [ruleNode("pass", "dep.manifest", "no dependency manifest in this input", [], { dec: "ok" }), ruleNode("dim", "dep.osv", "no packages to query", [], { right: "0 evaluated · no manifest", dec: "ignore" })]));
  } else if (dep.status === "FAILED") {
    rules.use({ id: "dep.manifest", evaluated: 1, fired: 0 });
    rules.use({ id: "dep.osv", evaluated: 0, fired: 0, applied: false, decision: "none", note: dep.reason });
    checks.push(check("fail", "dependencies", dep.reason ? `osv.dev unreachable · ${dep.reason}` : "osv.dev unreachable", [ruleNode("fail", "dep.osv", "the lookup failed · counted as not measured, never as zero findings", [], { right: "not applied", dec: "none" })]));
  } else {
    const queried = result.security.dependencyVulnerabilities.length;
    rules.use({ id: "dep.manifest", evaluated: 1, fired: 0 });
    rules.use({ id: "dep.osv", evaluated: queried, fired: vulnerable.length });
    checks.push(
      check(
        "pass",
        "dependencies",
        `${vulnerable.length} of ${queried} packages with known vulnerabilities`,
        [
          ruleNode("pass", "dep.manifest", "dependency manifest found", [], { dec: "ok" }),
          ruleNode("pass", "dep.osv", "one query per package and version", vulnerable.slice(0, SHOWN_FIRED_CAP).map((p) => inst(`${p.package}@${p.version}`, plural(p.vulnerabilities.length, "vulnerability"), "flag")), { right: evalText(queried, vulnerable.length), dec: vulnerable.length ? "flag" : "ok" }),
        ],
        { dec: vulnerable.length ? "flag" : undefined, open: vulnerable.length > 0 }
      )
    );
  }

  const failed = checks.filter((c) => c.g === "fail").length;
  const ran = checks.filter((c) => c.g !== "dim").length;
  return stage("ANALYSE", `${ran - failed} ran${failed ? ` · ${failed} not measured` : ""}`, checks);
}

// ---------- static: NORMALISE ----------

const SIGNAL_LABEL: Record<string, string> = {
  eslintErrorDensity: "eslint errors",
  eslintWarningDensity: "eslint warnings",
  duplicationPercent: "duplication",
  avgFunctionLength: "function length",
  avgCyclomaticComplexity: "complexity",
  docCoveragePercent: "doc coverage",
  secretsFound: "secrets",
  owaspFindingsCount: "owasp",
  apiHazardPenalty: "api hazards",
  dependencyVulnCriticalCount: "deps critical",
  dependencyVulnHighCount: "deps high",
  dependencyVulnMediumCount: "deps medium",
};

const NORMALISE_RULE_ID: Record<string, string> = {
  eslintErrorDensity: "es.error.normalise",
  eslintWarningDensity: "es.warning.normalise",
  duplicationPercent: "dup.normalise",
  avgFunctionLength: "len.normalise",
  avgCyclomaticComplexity: "cc.normalise",
  docCoveragePercent: "doc.normalise",
  secretsFound: "sec.normalise",
  owaspFindingsCount: "owasp.normalise",
  apiHazardPenalty: "hz.normalise",
  dependencyVulnCriticalCount: "dep.critical.normalise",
  dependencyVulnHighCount: "dep.high.normalise",
  dependencyVulnMediumCount: "dep.medium.normalise",
};

function normaliseCheck(s: SignalDerivation, evidence: TraceEvidence, eslintApplied: boolean, rules: RuleBook): TraceNode {
  const method = getMethod(s.methodId);
  const kids: TraceNode[] = [];
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

  if (s.name === "duplicationPercent") {
    const d = evidence.duplication;
    rules.use({ id: "dup.window", evaluated: d.windows, fired: 0, listHash: d.windowsHash });
    rules.use({ id: "dup.percent", evaluated: 1, fired: 0 });
    kids.push(ruleNode("pass", "dup.window", `k = 8 · identifiers → ID · literals → LIT · ${plural(d.windows, "window")}`));
    kids.push(ruleNode("pass", "dup.percent", `100 × ${d.repeatedWindows} repeated / ${d.windows} windows = ${one(d.percent)}`));
  }
  if (s.name === "avgFunctionLength") {
    const lengths = evidence.functions.map((f) => f.length);
    rules.use({ id: "len.count", evaluated: lengths.length, fired: 0 });
    rules.use({ id: "len.mean", evaluated: 1, fired: 0 });
    kids.push(ruleNode("pass", "len.count", `${plural(lengths.length, "function")} · physical lines, blanks and comments included`));
    kids.push(ruleNode("pass", "len.mean", `mean = ${num(mean(lengths))}`));
  }
  if (s.name === "avgCyclomaticComplexity") {
    const fns = evidence.functions;
    const over = fns.filter((f) => f.cc > CC_THRESHOLD);
    const shown = pick(fns, {
      fired: (f) => f.cc > CC_THRESHOLD,
      distance: (f) => Math.abs(f.cc - CC_THRESHOLD),
      node: (f) => inst(f.name, `L${f.line} · 1 + ${f.branches} + ${f.shortCircuits} = ${f.cc}`, f.cc > CC_THRESHOLD ? "flag" : "ok"),
      unit: `all ≤ ${CC_THRESHOLD} · max ${Math.max(0, ...fns.filter((f) => f.cc <= CC_THRESHOLD).map((f) => f.cc))}`,
    });
    rules.use({ id: "cc.count", evaluated: fns.length, fired: over.length, hidden: shown.hidden, listHash: shown.listHash });
    rules.use({ id: "cc.mean", evaluated: 1, fired: 0 });
    rules.use({ id: "cc.flag", evaluated: fns.length, fired: over.length, decision: "info" });
    kids.push(ruleNode("pass", "cc.count", "CC(f) = 1 + branches + short-circuits", shown.nodes, { right: evalText(fns.length, over.length), dec: over.length ? "flag" : "ok" }));
    kids.push(ruleNode("pass", "cc.mean", `(${fns.map((f) => f.cc).slice(0, 12).join(" + ")}${fns.length > 12 ? " + …" : ""}) / ${fns.length} = ${one(mean(fns.map((f) => f.cc)))}`));
    kids.push(ruleNode("pass", "cc.flag", `CC > ${CC_THRESHOLD} → ${plural(over.length, "function")} · not scored`, [], { dec: "info" }));
  }
  if (s.name === "docCoveragePercent") {
    const decls = evidence.declarations;
    const documented = decls.filter((d) => d.documented).length;
    const shown = pick(decls, {
      fired: (d) => !d.documented,
      distance: () => 0,
      node: (d) => inst(d.name, `L${d.line} · no leading doc comment`, "flag"),
      unit: "documented",
    });
    rules.use({ id: "doc.ratio", evaluated: decls.length, fired: decls.length - documented, hidden: shown.hidden, listHash: shown.listHash });
    kids.push(ruleNode("pass", "doc.ratio", `${documented} of ${decls.length} documented = ${one(s.raw)}`, shown.nodes.filter((n) => n.t !== "more" || decls.length - documented > SHOWN_FIRED_CAP), { right: evalText(decls.length, decls.length - documented), dec: decls.length - documented ? "flag" : "ok" }));
  }

  const normaliseId = NORMALISE_RULE_ID[s.name] ?? `norm.${s.name}`;
  const formula = method ? substitute(method.operationalExpression, { v: s.raw }) : String(s.raw);
  const eslintDependent = !eslintApplied && (s.name === "eslintErrorDensity" || s.name === "eslintWarningDensity");
  rules.use({ id: normaliseId, group: "NORMALISE", statement: method ? method.operationalExpression : s.name, formula: method?.operationalExpression, path: "modules/scoring/signal-definitions.ts", evaluated: 1, fired: 0 });
  kids.push(ruleNode("pass", normaliseId, `${formula} = ${num(s.normalised)}`));
  if (s.flags.length) kids.push(cont(`flags: ${s.flags.join(" · ")}`, "dim"));
  if (method) kids.push(via(`via ${method.id.replace(/^ecqs\./, "")}@${method.semver} · hash ${shortHash(method.contentHash)}`));

  const detail = `${formula} = ${num(s.normalised)}`;
  // A signal that depends on a ✗ earlier in the log says so and is not counted again.
  if (eslintDependent) return check("dim", SIGNAL_LABEL[s.name] ?? s.name, `${detail} · eslint not applied, so 0 findings was scored`, kids);
  return check("pass", SIGNAL_LABEL[s.name] ?? s.name, detail, kids);
}

function normaliseStage(derivation: EvaluationDerivation, evidence: TraceEvidence, eslintApplied: boolean, rules: RuleBook): TraceNode {
  const checks = derivation.signals.map((s) => normaliseCheck(s, evidence, eslintApplied, rules));
  if (derivation.ignored.length) checks.push(more(derivation.ignored.length, `${derivation.ignored.join(", ")} · no ECQS component uses them`, "ignore"));
  return stage("NORMALISE", plural(derivation.signals.length, "signal"), checks);
}

// ---------- static: AGGREGATE and WEIGHT ----------

const COMPONENT_LABEL: Record<string, string> = {
  maintainability: "maintainability",
  architecturalIntegrity: "architecture",
  security: "security",
  testing: "testing",
  documentation: "documentation",
  performance: "performance",
};

// "ISO/IEC 25010 · Maintainability › Testability (proxy)": where the standard places the dimension, and how directly.
const STRENGTH_TEXT = { DIRECT: "direct", SUB_CHARACTERISTIC: "sub-characteristic", PROXY: "proxy", ECQS_ADDITION: "ECQS addition, no 25010 attribute" } as const;
function isoTag(component: ComponentKey): string {
  const m = DIMENSION_MAPPINGS.find((d) => d.dimension === component);
  if (!m) return "iso25010 · no mapping";
  const characteristic = ISO_25010_2011.find((c) => c.id === m.characteristicId)?.name ?? m.characteristicId;
  const sub = m.subId ? findSub(m.subId)?.sub.name : null;
  return `via iso25010@${ISO_MAPPING_VERSION} · ${characteristic}${sub ? ` › ${sub}` : ""} (${STRENGTH_TEXT[m.strength]})`;
}

function aggregateStage(derivation: EvaluationDerivation, rules: RuleBook): TraceNode {
  const checks = derivation.components.map((c) => {
    const label = COMPONENT_LABEL[c.component]!;
    if (c.status === "DEFAULTED") {
      rules.use({ id: "agg.default", evaluated: null, fired: 0, decision: "none", applied: false });
      const reason = c.component === "architecturalIntegrity" ? "fixed 100 · not measured" : "fixed 70 · not measured";
      return check("fail", label, reason, [ruleNode("fail", "agg.default", c.defaultedReason ?? reason, [], { right: "fixed · not measured", dec: "none" })]);
    }
    rules.use({ id: "agg.mean", evaluated: c.signals.length, fired: 0 });
    if (c.penalties) {
      const parts = c.penalties.map((p) => `${p.count}×${p.perUnit}`).join(" + ");
      return check("pass", label, `clamp(100 − (${parts})) = ${num(c.value)}`, [ruleNode("pass", "agg.mean", "penalties from architecture counts", c.penalties.map((p) => inst(p.name, `${p.count} × ${p.perUnit} = ${p.points}`, p.points ? "flag" : "ok")))]);
    }
    const scores = c.signals.map((name) => derivation.signals.find((s) => s.name === name)!.normalised);
    return check("pass", label, `mean(${scores.map(num).join(", ")}) = ${num(c.value)}`, [ruleNode("pass", "agg.mean", `${plural(c.signals.length, "signal")}: ${c.signals.map((n) => SIGNAL_LABEL[n] ?? n).join(", ")}`)]);
  });
  const failed = checks.filter((c) => c.g === "fail").length;
  const tagged = checks.map((c, i) => ({ ...c, k: [...(c.k ?? []), via(isoTag(derivation.components[i]!.component))] }));
  return stage("AGGREGATE", `${checks.length - failed} measured${failed ? ` · ${failed} fixed` : ""}`, tagged);
}

function bandOf(score: number, benchmarks: readonly { min: number; label: string }[]): string {
  return benchmarks.find((b) => score >= b.min)!.label;
}

function weightStage(result: StaticAnalysisWithSignalsResult, derivation: EvaluationDerivation, rules: RuleBook): TraceNode {
  const audit = result.ecqs.audit!;
  const wr = audit.weightResolution;
  const sum = Object.values(derivation.weights).reduce((s, v) => s + v, 0);
  rules.use({ id: "wt.sum", evaluated: 1, fired: 0 });
  rules.use({ id: "wt.total", evaluated: 1, fired: 0 });
  rules.use({ id: "wt.band", evaluated: 1, fired: 0 });
  const terms = derivation.components.map((c) => `${num(c.weight)}×${num(c.value)}`).join(" + ");
  const band = bandOf(derivation.total, result.ecqs.methodology.benchmarks);
  const minBand = result.ecqs.methodology.benchmarks;
  const fallback = wr?.source === "FALLBACK_BALANCED";
  const sourceText = wr?.source === "PROFILE_ID" ? "selected profile" : wr?.source === "USER_DEFAULT" ? "default profile" : "built-in Balanced weights";
  const kids: TraceNode[] = [
    cont(terms),
    ruleNode("pass", "wt.sum", `weights total ${num(sum * 100)}%`),
    ruleNode("pass", "wt.total", `Σ wᵢ·Cᵢ = ${one(derivation.total)}`),
    ruleNode("pass", "wt.band", `${one(derivation.total)} ≥ ${minBand.find((b) => b.label === band)!.min} → ${band}`),
  ];
  const fixedShare = Math.round(audit.defaultedWeightShare * 100);
  if (fixedShare > 0) kids.push(cont(`${fixedShare}% of weight is fixed: score range ${one(audit.scoreInterval.low)}–${one(audit.scoreInterval.high)}`, "dim"));
  return stage("WEIGHT", `Σ wᵢ·Cᵢ = ${one(derivation.total)}`, [
    check(fallback ? "fail" : "pass", "total", fallback ? `fallback weights · ${wr?.reason ?? "profile could not be loaded"}` : `weights from the ${sourceText}`, kids, { open: true }),
  ]);
}

// ---------- assembly ----------

interface AssembleInput {
  kind: TraceKind;
  traceId: string;
  prompt: string;
  stages: TraceNode[];
  result: string;
  saved: boolean;
  source: TraceSourceFacts | null;
  derivation: EvaluationDerivation | null;
  rules: RuleBook;
  refs?: Trace["refs"];
  iso25010?: IsoCoverage | null;
  createdAt?: string;
}

type EventContent = Omit<TraceEvent, "prev" | "hash">;

function eventContents(stages: TraceNode[], startSeq: number): EventContent[] {
  const out: EventContent[] = [];
  let seq = startSeq;
  for (const st of stages) {
    for (const c of st.k ?? []) {
      if (c.t !== "check" || !c.g) continue;
      out.push({ seq: seq++, stage: st.n ?? "", check: c.n ?? "", result: c.g, detail: c.d });
    }
  }
  return out;
}

function assemble(input: AssembleInput): Trace {
  const { events: bodyEvents, rootHash: bodyRoot } = chainEvents(eventContents(input.stages, 0));
  const rulesList = input.rules.list();
  const draft = { events: bodyEvents, rootHash: bodyRoot, derivation: input.derivation, nodes: input.stages, rulebook: { head: "", rules: rulesList } };
  const verified = verifyTrace(draft);

  const verifyStage: TraceNode = {
    ...stage(
      "VERIFY",
      `${verified.passed} of ${verified.total} checks`,
      verified.checks.map((c) => check(c.pass ? "pass" : "fail", c.id, c.detail))
    ),
    ver: true,
  };
  const commitStage = stage("COMMIT", input.saved ? `saved · ${plural(bodyEvents.length + verified.total, "event")}` : "not saved · save failed", [
    input.saved ? check("pass", "saved", `${plural(bodyEvents.length + verified.total + 1, "event")} recorded`) : check("fail", "saved", "not saved · save failed"),
  ]);

  const nodes = [...input.stages, verifyStage, commitStage];
  const { events, rootHash } = chainEvents(eventContents(nodes, 0));
  const counts = nodes.reduce((a, n) => ({ p: a.p + (n.cnt?.p ?? 0), f: a.f + (n.cnt?.f ?? 0) }), { p: 0, f: 0 });
  const rbHash = rulebookHash(rulesList);
  const fired = rulesList.filter((r) => r.fired > 0).length;

  return {
    schema: TRACE_SCHEMA,
    kind: input.kind,
    traceId: input.traceId,
    prompt: input.prompt,
    rulebookHash: rbHash,
    rootHash,
    methodSetHash: input.derivation?.methodSetHash ?? null,
    result: input.result,
    nodes,
    rulebook: { head: `rulebook ${shortHash(rbHash)} · ${plural(rulesList.length, "rule")} · all deterministic · ${fired} fired`, rules: rulesList },
    events,
    counts,
    saved: input.saved,
    source: input.source,
    derivation: input.derivation,
    ...(input.refs ? { refs: input.refs } : {}),
    ...(input.iso25010 !== undefined ? { iso25010: input.iso25010 } : {}),
    createdAt: input.createdAt ?? new Date().toISOString(),
  };
}

const promptFor = (kind: TraceKind, traceId: string) => `trace run_${traceId.replace(/-/g, "").slice(0, 6)}${kind === "static" ? "" : ` · ${kind}`}`;

// ---------- public builders ----------

export interface StaticTraceInput {
  traceId: string;
  source: TraceSourceInput;
  result: StaticAnalysisWithSignalsResult;
  evidence: TraceEvidence;
  derivation: EvaluationDerivation;
  saved: boolean;
  createdAt?: string;
}

export function buildStaticTrace(input: StaticTraceInput): Trace {
  const rules = new RuleBook();
  const facts = sourceFacts(input.source);
  const eslintApplied = isStaticAnalysisLanguageSupported(input.source.language);
  const stages = [
    sourceStage(facts, input.source.code, rules),
    analyseStage(input.result, input.evidence, input.source.language, rules),
    normaliseStage(input.derivation, input.evidence, eslintApplied, rules),
    aggregateStage(input.derivation, rules),
    weightStage(input.result, input.derivation, rules),
  ];
  const audit = input.result.ecqs.audit!;
  const incomplete = audit.scoreStatus === "INCOMPLETE" ? ` · measured ${Math.round(audit.measuredWeightShare * 100)}% of weight` : "";
  return assemble({
    kind: "static",
    traceId: input.traceId,
    prompt: promptFor("static", input.traceId),
    stages,
    result: `${one(input.result.ecqs.score)} ${input.result.ecqs.interpretation}${incomplete}`,
    saved: input.saved,
    source: facts,
    derivation: input.derivation,
    rules,
    iso25010: input.result.ecqs.audit?.iso25010 ?? null,
    createdAt: input.createdAt,
  });
}

export interface DynamicTraceInput {
  traceId: string;
  source: TraceSourceInput;
  result: DynamicAnalysisResult;
  saved: boolean;
  createdAt?: string;
}

export function buildDynamicTrace(input: DynamicTraceInput): Trace {
  const rules = new RuleBook();
  const facts = sourceFacts(input.source);
  const { result } = input;
  const L = SNIPPET_SANDBOX_LIMITS;
  const stages: TraceNode[] = [sourceStage(facts, input.source.code, rules)];
  let outcome: string;

  if (!result.supported) {
    rules.use({ id: "run.exit", evaluated: 0, fired: 0, applied: false, decision: "none", note: "language not supported" });
    stages.push(stage("RUN", "not run", [check("fail", "run.exit", `dynamic execution is not supported for ${input.source.language}`)]));
    outcome = `not run · ${input.source.language} is not supported`;
  } else {
    rules.use({ id: "sbx.network", evaluated: 1, fired: 0 });
    rules.use({ id: "sbx.limits", evaluated: 1, fired: 0 });
    rules.use({ id: "sbx.timeout", evaluated: 1, fired: 0 });
    stages.push(
      stage("SANDBOX", L.image, [
        check(L.network ? "fail" : "pass", "sbx.network", L.network ? "network enabled" : "network disabled"),
        check("pass", "sbx.limits", `memory ${L.memoryMb} MB · ${L.vcpus} vCPU · ${L.pids} PIDs`),
        check("pass", "sbx.timeout", `timeout ${L.timeoutSeconds} s · hang guard +${L.hangGraceSeconds} s`),
      ])
    );
    rules.use({ id: "run.exit", evaluated: 1, fired: 0 });
    rules.use({ id: "run.timeout", evaluated: 1, fired: result.timedOut ? 1 : 0 });
    rules.use({ id: "run.output", evaluated: 1, fired: 0 });
    const exited0 = result.exitCode === 0;
    stages.push(
      stage("RUN", `exit ${result.exitCode ?? "?"}`, [
        check(exited0 ? "pass" : "fail", "run.exit", `exit ${result.exitCode ?? "unknown"}`),
        check(result.timedOut ? "fail" : "pass", "run.timeout", `exit 124 or 137 means timed out · ${result.timedOut ? "triggered" : "not triggered"}`),
        check("pass", "run.output", `${result.output.length.toLocaleString("en-US")} chars · cap ${L.outputLimit.toLocaleString("en-US")}`),
      ])
    );
    outcome = result.timedOut ? `timed out after ${(result.durationMs / 1000).toFixed(2)} s` : `exited ${result.exitCode ?? "?"} after ${(result.durationMs / 1000).toFixed(2)} s`;
  }

  return assemble({ kind: "dynamic", traceId: input.traceId, prompt: promptFor("dynamic", input.traceId), stages, result: outcome, saved: input.saved, source: facts, derivation: null, rules, createdAt: input.createdAt });
}

export interface RefactorTraceInput {
  traceId: string;
  source: TraceSourceInput;
  suggestions: { before: string }[];
  saved: boolean;
  createdAt?: string;
}

export function buildRefactorTrace(input: RefactorTraceInput): Trace {
  const rules = new RuleBook();
  const facts = sourceFacts(input.source);
  const chars = input.source.code.length;
  const truncated = chars > MAX_AI_SNIPPET_CHARS;
  rules.use({ id: "ref.truncate", evaluated: 1, fired: truncated ? 1 : 0, decision: truncated ? "info" : "ok" });
  rules.use({ id: "ref.model", evaluated: 1, fired: 0, decision: "info", note: "language model · not recomputed" });
  rules.use({ id: "ref.schema", evaluated: 1, fired: 0 });

  const located = input.suggestions.map((s) => locateSnippet(input.source.code, s.before));
  const found = located.filter(Boolean).length;
  const matchChecks = input.suggestions.map((_, i) => {
    const hit = located[i];
    return hit
      ? check("pass", "ref.match", `#${i + 1} ${hit.kind === "exact" ? "exact match" : "whitespace-tolerant match"} at L${hit.line}`)
      : check("fail", "ref.match", `#${i + 1} text not found · cannot be applied`);
  });
  rules.use({ id: "ref.match", evaluated: input.suggestions.length, fired: input.suggestions.length - found, decision: "info" });

  const stages: TraceNode[] = [
    sourceStage(facts, input.source.code, rules),
    stage("INPUT", "", [check("pass", "ref.truncate", truncated ? `first ${MAX_AI_SNIPPET_CHARS.toLocaleString("en-US")} of ${chars.toLocaleString("en-US")} chars sent` : `all ${chars.toLocaleString("en-US")} chars sent`)]),
    stage("MODEL", "llm · not recomputed", [
      check("pass", "ref.model", `${llmModelName()} · prompt ${shortHash(contentHash(SNIPPET_REFACTOR_SYSTEM_PROMPT))}`),
      check("pass", "ref.schema", `output matches schema · ${plural(input.suggestions.length, "suggestion")} · limit ${MAX_SNIPPET_SUGGESTIONS}`),
    ]),
    stage("LOCATE", input.suggestions.length ? `${found} of ${input.suggestions.length} found in the source` : "no suggestions", input.suggestions.length ? matchChecks : [check("pass", "ref.match", "no suggestions · the code looks clean")]),
  ];
  const result = input.suggestions.length ? `${found} of ${input.suggestions.length} suggestions can be applied` : "no suggestions · the code looks clean";
  return assemble({ kind: "refactor", traceId: input.traceId, prompt: promptFor("refactor", input.traceId), stages, result, saved: input.saved, source: facts, derivation: null, rules, createdAt: input.createdAt });
}

export interface CompareSide {
  runId: string | null;
  source: TraceSourceInput;
  score: number;
  /** Counts from the side's own static trace, so the compare log can point at it. */
  counts: { p: number; f: number } | null;
  signalNames: string[];
  weights: Record<string, number>;
}

export interface CompareTraceInput {
  traceId: string;
  A: CompareSide;
  B: CompareSide;
  winner: "A" | "B" | "tie";
  saved: boolean;
  createdAt?: string;
}

export function buildCompareTrace(input: CompareTraceInput): Trace {
  const rules = new RuleBook();
  const { A, B } = input;
  const sideStage = (name: string, side: CompareSide) =>
    stage(name, `static · ${side.runId ? `run_${side.runId.replace(/-/g, "").slice(0, 6)}` : "not saved"} · ${one(side.score)}`, [
      check(side.counts ? "pass" : "dim", "static trace", side.counts ? `${side.counts.p} ✓ · ${side.counts.f} ✗ · open in Static` : "no trace · open in Static"),
    ]);

  const sameWeights = canonicalJson(A.weights) === canonicalJson(B.weights);
  const sameSignals = canonicalJson([...A.signalNames].sort()) === canonicalJson([...B.signalNames].sort());
  const truncated = [A, B].filter((s) => s.source.code.length > MAX_AI_SNIPPET_CHARS).length;
  rules.use({ id: "cmp.weights", evaluated: 1, fired: sameWeights ? 0 : 1 });
  rules.use({ id: "cmp.signals", evaluated: 1, fired: sameSignals ? 0 : 1 });
  rules.use({ id: "cmp.input", evaluated: 2, fired: truncated, decision: "info" });
  rules.use({ id: "cmp.winner", evaluated: 1, fired: 0 });

  const compareStage = stage("COMPARE", "", [
    check(sameWeights ? "pass" : "fail", "same weights", sameWeights ? "both sides scored with the same weights" : "the two sides used different weights"),
    check(sameSignals ? "pass" : "fail", "same checks", sameSignals ? `${plural(A.signalNames.length, "signal")} on each side` : `A ${plural(A.signalNames.length, "signal")} · B ${plural(B.signalNames.length, "signal")}`),
    check("pass", "llm input", `first ${MAX_AI_SNIPPET_CHARS.toLocaleString("en-US")} chars of each source · llm${truncated ? ` · ${truncated} truncated` : ""}`),
    check("pass", "winner", `decided by ECQS score, not the model's verdict · ${input.winner === "tie" ? "tie" : `${input.winner} is higher`}`),
  ]);
  const delta = A.score - B.score;
  const favours = Math.round(delta * 10) === 0 ? "scores tie" : `score favours ${delta > 0 ? "A" : "B"}`;
  return assemble({
    kind: "compare",
    traceId: input.traceId,
    prompt: promptFor("compare", input.traceId),
    stages: [sideStage("A", A), sideStage("B", B), compareStage],
    result: `A ${one(A.score)} · B ${one(B.score)} · ${favours}`,
    saved: input.saved,
    source: null,
    derivation: null,
    rules,
    refs: { A: A.runId, B: B.runId },
    createdAt: input.createdAt,
  });
}
