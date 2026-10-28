import type Parser from "tree-sitter";
import { parse, isParseableLanguage } from "@infra/parsing/parser";
import type { StaticFinding } from "./eslint-analyzer";

const MAX_SYNTAX_FINDINGS = 20;

type SyntaxNode = Parser.SyntaxNode;

function describe(node: SyntaxNode, source: string): string {
  if (node.isMissing) return `Syntax error: missing ${node.type.replace(/_/g, " ")}`;
  const line = source.split("\n")[node.startPosition.row] ?? "";
  const snippet = line.slice(node.startPosition.column, node.startPosition.column + 30).trim();
  return snippet ? `Syntax error near "${snippet}"` : "Syntax error: unexpected end of code";
}

// Collects the innermost ERROR / MISSING nodes of a tree-sitter parse - the nodes the grammar could not fit
// into the language - so a snippet that does not parse is reported with the line it breaks on.
function collectErrors(node: SyntaxNode, out: SyntaxNode[]): void {
  if (out.length >= MAX_SYNTAX_FINDINGS) return;
  if (node.isMissing) {
    out.push(node);
    return;
  }
  if (!node.hasError) return;
  const before = out.length;
  for (const child of node.children) collectErrors(child, out);
  // An ERROR node with no more specific culprit inside it is itself the finding.
  if (node.type === "ERROR" && out.length === before) out.push(node);
}

// JavaScript/TypeScript parse errors come from ESLint's own parser (eslint-analyzer.ts), which also understands
// JSX in .ts files; every other supported language is checked here with its tree-sitter grammar.
export function findSyntaxErrors(code: string, language: string): StaticFinding[] {
  const lang = language.toLowerCase();
  if (!isParseableLanguage(lang) || ["javascript", "typescript", "jsx", "tsx"].includes(lang)) return [];

  const tree = parse(code, lang);
  if (!tree || !tree.rootNode.hasError) return [];

  const nodes: SyntaxNode[] = [];
  collectErrors(tree.rootNode, nodes);
  return nodes.map((node) => ({
    line: node.startPosition.row + 1,
    column: node.startPosition.column + 1,
    ruleId: "syntax-error",
    severity: "error" as const,
    message: describe(node, code),
  }));
}
