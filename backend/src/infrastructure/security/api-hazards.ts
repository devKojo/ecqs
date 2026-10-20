import type Parser from "tree-sitter";
import type { SampledFile } from "@infra/signals/sample-parser";
import { namedDescendants, parseFiles, type AstFile } from "@infra/parsing/ast-utils";
import {
  API_HAZARD_RULES,
  type ArgInfo,
  type HazardCategory,
  type HazardConfidence,
  type HazardMatch,
  type HazardRule,
  type HazardSeverity,
} from "./api-hazard-rules";

type SyntaxNode = Parser.SyntaxNode;

export interface ApiHazardFinding {
  ruleId: string;
  category: HazardCategory;
  severity: HazardSeverity;
  cweId: string;
  file: string;
  line: number;
  column: number;
  snippet: string;
  title: string;
  message: string;
  remediation: string;
  replacement?: string;
  deprecatedSince?: string;
  removedIn?: string;
  confidence: HazardConfidence;
}

// Points deducted from the Security score per finding (see `apiHazardPenalty`): a critical issue
// alone costs a quarter of the score, a low-severity deprecation a few points.
export const SEVERITY_PENALTY: Record<HazardSeverity, number> = { critical: 25, high: 15, medium: 8, low: 3 };

// The `apiHazardPenalty` metric: summed severity points, capped at 100 so one noisy file cannot
// push the metric beyond what the 0-100 normalisation can express.
export function apiHazardPenalty(findings: Pick<ApiHazardFinding, "severity">[]): number {
  return Math.min(100, findings.reduce((sum, f) => sum + SEVERITY_PENALTY[f.severity], 0));
}

// ---- node-shape helpers (one place that knows each grammar's node/field names) -----------------

const CONSTRUCT_NODE_TYPES = new Set(["new_expression", "object_creation_expression"]);
const PROPERTY_NODE_TYPES = new Set(["pair", "keyword_argument", "keyed_element", "assignment_expression"]);
const STRING_LITERAL_RE = /^[A-Za-z]{0,2}@?("""|'''|"|'|`)([\s\S]*)\1$/;
const SECRET_WORDS = new Set(["token", "secret", "password", "passwd", "pwd", "passphrase", "key", "apikey", "nonce", "salt", "session", "sessionid", "otp", "csrf", "credential", "credentials", "iv"]);

function stringValue(node: SyntaxNode, file: AstFile): string | null {
  if (!file.profile.stringNodeTypes.includes(node.type)) return null;
  const m = STRING_LITERAL_RE.exec(node.text.trim());
  if (!m) return null;
  // A template literal / f-string with substitutions is not a plain constant.
  if ((node.type === "template_string" || (file.language === "python" && /^[fF]/.test(node.text))) && /\$\{|\{[^}]*\}/.test(m[2]!)) return null;
  return m[2]!;
}

function argumentList(call: SyntaxNode): SyntaxNode | null {
  return call.childForFieldName("arguments") ?? call.namedChildren.find((c) => /argument/.test(c.type)) ?? null;
}

function argInfo(call: SyntaxNode, file: AstFile): ArgInfo {
  const positional: SyntaxNode[] = [];
  const keywords = new Map<string, SyntaxNode>();
  for (const child of argumentList(call)?.namedChildren ?? []) {
    if (child.type === "comment") continue;
    if (child.type === "keyword_argument") {
      const name = child.childForFieldName("name")?.text;
      const value = child.childForFieldName("value");
      if (name && value) keywords.set(name, value);
      continue;
    }
    // C# wraps every argument in an `argument` node.
    positional.push(child.type === "argument" && child.namedChildCount === 1 ? child.namedChild(0)! : child);
  }
  return { positional, keywords, string: (i) => (positional[i] ? stringValue(positional[i]!, file) : null) };
}

function constructedType(node: SyntaxNode): string | null {
  return (node.childForFieldName("constructor") ?? node.childForFieldName("type"))?.text ?? null;
}

function stripQuotes(text: string): string {
  return text.replace(/^["'`]+|["'`]+$/g, "");
}

// `name = value` style nodes, normalised: object keys, keyword arguments, Go keyed elements and
// plain assignments (`a.b.name = value`, `env["NAME"] = value`).
function propertyOf(node: SyntaxNode, file: AstFile): { name: string; value: string } | null {
  switch (node.type) {
    case "pair": {
      const key = node.childForFieldName("key");
      const value = node.childForFieldName("value");
      return key && value ? { name: stripQuotes(key.text), value: value.text.trim() } : null;
    }
    case "keyword_argument": {
      const name = node.childForFieldName("name");
      const value = node.childForFieldName("value");
      return name && value ? { name: name.text, value: value.text.trim() } : null;
    }
    case "keyed_element": {
      const [key, value] = node.namedChildren;
      return key && value ? { name: key.text, value: value.text.trim() } : null;
    }
    case "assignment_expression": {
      const left = node.childForFieldName("left");
      const right = node.childForFieldName("right");
      if (!left || !right) return null;
      if (left.type === "subscript_expression") {
        const index = left.childForFieldName("index");
        const literal = index ? stringValue(index, file) : null;
        return literal !== null ? { name: literal, value: right.text.trim() } : null;
      }
      const name = left.childForFieldName("property")?.text ?? left.childForFieldName("name")?.text ?? left.text.split(".").pop()!;
      return { name, value: right.text.trim() };
    }
    default:
      return null;
  }
}

// The modules a node imports: `import x`, `from x import y`, `require("x")`, Go import specs, Java
// imports, C# usings and C/C++ includes - reduced to bare module names.
function importedModules(node: SyntaxNode, file: AstFile): string[] {
  switch (file.language) {
    case "python":
      if (node.type === "import_from_statement") {
        const module = node.childForFieldName("module_name")?.text;
        return module ? [module] : [];
      }
      return node.namedChildren.map((c) => (c.type === "aliased_import" ? c.childForFieldName("name")?.text : c.type === "dotted_name" ? c.text : undefined)).filter((m): m is string => !!m);
    case "go": {
      const literal = node.descendantsOfType(file.profile.stringNodeTypes)[0];
      return literal ? [stripQuotes(literal.text)] : [];
    }
    case "java":
      return [node.text.replace(/^import\s+(static\s+)?/, "").replace(/;\s*$/, "").trim()];
    case "csharp":
      return [node.text.replace(/^(global\s+)?using\s+(static\s+)?/, "").replace(/;\s*$/, "").trim()];
    case "c":
    case "cpp":
      return [(node.childForFieldName("path")?.text ?? "").replace(/^[<"]|[>"]$/g, "")];
    default: {
      const source = node.childForFieldName("source");
      return source ? [stripQuotes(source.text)] : [];
    }
  }
}

// Names an expression is being bound to, climbing out of it: `const token = ...`, `token = ...`,
// `{ apiKey: ... }`, `x := ...`, and - for `return <expr>` - the enclosing function's own name.
// Used to limit "weak random" rules to values that are plausibly secrets.
const BINDING_NAME_FIELDS: Record<string, string[]> = {
  variable_declarator: ["name"],
  init_declarator: ["declarator"],
  assignment: ["left"],
  assignment_expression: ["left"],
  short_var_declaration: ["left"],
  pair: ["key"],
  keyed_element: [],
  keyword_argument: ["name"],
};
const RETURN_TYPES = new Set(["return_statement", "return"]);

function isSecretName(name: string): boolean {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return words.some((w) => SECRET_WORDS.has(w)) || /(apikey|secretkey|privatekey|sessionid)/.test(name.toLowerCase());
}

function inSecretContext(node: SyntaxNode, file: AstFile): boolean {
  let sawReturn = false;
  let current: SyntaxNode | null = node.parent;
  for (let depth = 0; current && depth < 12; depth++, current = current.parent) {
    if (RETURN_TYPES.has(current.type)) sawReturn = true;
    const fields = BINDING_NAME_FIELDS[current.type];
    if (fields) {
      let names = fields.map((f) => current!.childForFieldName(f)?.text ?? "");
      // Some grammars give the declared name no field (e.g. C# declarators, Go keyed elements): take the first child.
      if (names.every((n) => !n)) names = [current.namedChild(0)?.text ?? ""];
      if (names.some((n) => n && isSecretName(n.replace(/^[^A-Za-z_]+/, "")))) return true;
    }
    if (file.profile.functionNodeTypes.includes(current.type)) {
      const name = current.childForFieldName("name")?.text;
      return sawReturn && !!name && isSecretName(name);
    }
  }
  return false;
}

function enclosingCallee(node: SyntaxNode, file: AstFile): string | null {
  let current: SyntaxNode | null = node.parent;
  for (let depth = 0; current && depth < 5; depth++, current = current.parent) {
    if (file.profile.callNodeTypes.includes(current.type)) return file.profile.calleeName(current);
    if (CONSTRUCT_NODE_TYPES.has(current.type)) return constructedType(current);
  }
  return null;
}

function snippetOf(node: SyntaxNode): string {
  const firstLine = node.text.split("\n")[0]!.trim();
  return firstLine.length > 160 ? `${firstLine.slice(0, 157)}...` : firstLine;
}

// ---- scanner ----------------------------------------------------------------------------------

interface Hit {
  rule: HazardRule;
  node: SyntaxNode;
}

function matchesNode(match: HazardMatch, node: SyntaxNode, file: AstFile): boolean {
  switch (match.kind) {
    case "call": {
      if (!file.profile.callNodeTypes.includes(node.type)) return false;
      const callee = file.profile.calleeName(node);
      return !!callee && match.callee.test(callee) && (!match.args || match.args(argInfo(node, file)));
    }
    case "construct": {
      if (!CONSTRUCT_NODE_TYPES.has(node.type)) return false;
      const type = constructedType(node);
      return !!type && match.type.test(type) && (!match.args || match.args(argInfo(node, file)));
    }
    case "property": {
      if (!PROPERTY_NODE_TYPES.has(node.type)) return false;
      const prop = propertyOf(node, file);
      if (!prop || !match.name.test(prop.name) || !match.value.test(prop.value)) return false;
      if (!match.inCall) return true;
      const callee = enclosingCallee(node, file);
      return !!callee && match.inCall.test(callee);
    }
    case "node":
      return match.types.includes(node.type) && match.text.test(node.text);
    case "method": {
      if (!file.profile.methodNodeTypes.includes(node.type)) return false;
      const name = node.childForFieldName("name")?.text;
      if (!name || !match.name.test(name)) return false;
      const params = node.childForFieldName("parameters");
      return match.maxParams === undefined || (params?.namedChildCount ?? 0) <= match.maxParams;
    }
    case "import":
      return false; // handled separately: imports are evaluated per import node / require() call
  }
}

const REQUIRE_CALLEE = /^require$/;

// Finds deprecated, removed and insecure API usage by matching the rule catalogue against each file's
// syntax tree. One tree walk per file; findings for the same rule on the same line are reported once.
export function scanApiHazards(files: SampledFile[]): ApiHazardFinding[] {
  const findings: ApiHazardFinding[] = [];

  for (const file of parseFiles(files)) {
    const rules = API_HAZARD_RULES.filter((r) => r.languages.includes(file.language));
    if (rules.length === 0) continue;

    const nodes = namedDescendants(file.root);
    const isJs = ["javascript", "typescript", "jsx", "tsx"].includes(file.language);

    // Pass 1: which modules does this file import (for `requireImport` rules and import rules).
    const importHits: { module: string; node: SyntaxNode }[] = [];
    for (const node of nodes) {
      if (file.profile.importNodeTypes.includes(node.type)) {
        for (const module of importedModules(node, file)) if (module) importHits.push({ module, node });
      } else if (isJs && file.profile.callNodeTypes.includes(node.type) && REQUIRE_CALLEE.test(file.profile.calleeName(node) ?? "")) {
        const module = argInfo(node, file).string(0);
        if (module) importHits.push({ module, node });
      }
    }
    const importedNames = importHits.map((h) => h.module);

    // Pass 2: match every rule against every node.
    const hits: Hit[] = [];
    const eligible = rules.filter((r) => !r.requireImport || importedNames.some((m) => r.requireImport!.test(m)));

    for (const rule of eligible) {
      const matchers = Array.isArray(rule.match) ? rule.match : [rule.match];
      for (const match of matchers) {
        if (match.kind !== "import") continue;
        for (const { module, node } of importHits) if (match.module.test(module)) hits.push({ rule, node });
      }
    }
    for (const node of nodes) {
      for (const rule of eligible) {
        const matchers = Array.isArray(rule.match) ? rule.match : [rule.match];
        if (!matchers.some((m) => matchesNode(m, node, file))) continue;
        if (rule.secretContext && !inSecretContext(node, file)) continue;
        hits.push({ rule, node });
      }
    }

    const seen = new Set<string>();
    for (const { rule, node } of hits) {
      const line = node.startPosition.row + 1;
      const key = `${rule.id}:${line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      findings.push({
        ruleId: rule.id,
        category: rule.category,
        severity: rule.severity,
        cweId: rule.cweId,
        file: file.path,
        line,
        column: node.startPosition.column + 1,
        snippet: snippetOf(node),
        title: rule.title,
        message: rule.message,
        remediation: rule.remediation,
        ...(rule.replacement ? { replacement: rule.replacement } : {}),
        ...(rule.deprecatedSince ? { deprecatedSince: rule.deprecatedSince } : {}),
        ...(rule.removedIn ? { removedIn: rule.removedIn } : {}),
        confidence: rule.confidence,
      });
    }
  }

  return findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.ruleId.localeCompare(b.ruleId));
}
