import type Parser from "tree-sitter";
import type { SampledFile } from "../signals/sample-parser";
import { languageForPath } from "../signals/sample-parser";
import { parse, isParseableLanguage } from "./parser";
import { profileFor, type LanguageProfile } from "./language-profiles";
import type { CanonicalLanguage } from "./grammars";

export interface AstFile {
  path: string;
  content: string;
  language: CanonicalLanguage;
  profile: LanguageProfile;
  root: Parser.SyntaxNode;
}

// Parses every sampled file whose extension maps to a supported language,
// silently skipping files that don't parse (unsupported language, missing
// grammar, or a syntax error so severe the parser produced nothing usable).
export function parseFiles(files: SampledFile[]): AstFile[] {
  const parsed: AstFile[] = [];

  for (const file of files) {
    const language = languageForPath(file.path);
    if (!isParseableLanguage(language)) continue;

    const tree = parse(file.content, language);
    if (!tree) continue;

    parsed.push({
      path: file.path,
      content: file.content,
      language,
      profile: profileFor(language),
      root: tree.rootNode,
    });
  }

  return parsed;
}

export function lineSpan(node: Parser.SyntaxNode): number {
  return node.endPosition.row - node.startPosition.row + 1;
}

export function isInsideType(node: Parser.SyntaxNode, ancestorTypes: string[]): boolean {
  let current = node.parent;
  while (current) {
    if (ancestorTypes.includes(current.type)) return true;
    current = current.parent;
  }
  return false;
}

// SyntaxNode has no "all descendants" accessor (descendantsOfType requires an
// explicit type list) — this walks every named descendant so predicate-based
// checks (isBranchNode, isLogicalOperator, ...) can be applied generically.
export function namedDescendants(root: Parser.SyntaxNode): Parser.SyntaxNode[] {
  const result: Parser.SyntaxNode[] = [];
  const stack: Parser.SyntaxNode[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    result.push(node);
    for (let i = node.namedChildCount - 1; i >= 0; i--) {
      const child = node.namedChild(i);
      if (child) stack.push(child);
    }
  }
  return result;
}

// Some grammars reuse a node-type string for both a named rule and an
// anonymous keyword token (e.g. tree-sitter-javascript's `class` names both
// the class-expression node AND the bare `class` keyword) — descendantsOfType
// matches both, so callers that need only the named rule filter through this.
export function namedDescendantsOfType(node: Parser.SyntaxNode, types: string[]): Parser.SyntaxNode[] {
  return node.descendantsOfType(types).filter((n) => n.isNamed);
}

export function average(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, v) => sum + v, 0) / values.length;
}
