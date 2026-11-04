import { createHash } from "node:crypto";
import type { SampledFile } from "./sample-parser";
import { parseFiles, lineSpan, namedDescendantsOfType } from "@infra/parsing/ast-utils";
import type Parser from "tree-sitter";
import type { LanguageProfile } from "@infra/parsing/language-profiles";
import { collectGrams } from "./maintainability-signals";
import { CREDENTIAL_PATTERNS, HIGH_ENTROPY_MIN_LENGTH, HIGH_ENTROPY_THRESHOLD, hasCredentialLikeName, shannonEntropy } from "./security-signals";

// Per-instance evidence for the Trace (traceability spec, section 5). The signal extractors return only the aggregate
// the score uses; this module walks the same syntax trees with the same node types and the same tests and reports the
// individual cases behind each aggregate, so the Trace can show what each rule saw.
//
// It is read-only and changes no score. trace-evidence.test.ts asserts that every aggregate recomputed from this
// evidence equals the value the real extractor returns, so the two cannot drift apart.
//
// Privacy: nothing here carries source text. Function names are identifiers, and string literals are reduced to their
// line, length and entropy (spec 5: "String literals are never printed").

type SyntaxNode = Parser.SyntaxNode;

export interface FunctionEvidence {
  name: string;
  line: number;
  /** Branch nodes inside the function's own body (nested functions excluded). */
  branches: number;
  /** Short-circuit logical operators inside the function's own body. */
  shortCircuits: number;
  /** CC = 1 + branches + shortCircuits. */
  cc: number;
  /** Physical lines, blanks and comments included. */
  length: number;
}

export interface DeclarationEvidence {
  name: string;
  line: number;
  documented: boolean;
}

export interface LiteralEvidence {
  line: number;
  length: number;
  /** Shannon entropy in bits per character of the literal's inner text. */
  entropy: number;
  /** Length at or above the entropy test's minimum, so the test was applied to it. */
  tested: boolean;
  /** Passed the entropy test (length >= 20 and H >= 4.0). */
  flagged: boolean;
}

export interface SecretEvidence {
  literalsScanned: number;
  /** String literals the entropy test applied to. */
  literals: LiteralEvidence[];
  /** Credential formats matched (AWS key, JWT, PEM). */
  formatMatches: { line: number; kind: string }[];
  /** String literals assigned to a credential-named variable or key. */
  nameMatches: { line: number }[];
}

export interface DuplicationEvidence {
  windows: number;
  repeatedWindows: number;
  percent: number;
  /** Hash of every window hash in order, so the list is recorded even though it is not shown. */
  windowsHash: string;
}

export interface TraceEvidence {
  functions: FunctionEvidence[];
  declarations: DeclarationEvidence[];
  duplication: DuplicationEvidence;
  secrets: SecretEvidence;
}

function nodeName(node: SyntaxNode): string {
  const named = node.childForFieldName("name") ?? node.childForFieldName("declarator");
  const text = named?.text ?? "";
  // A declarator can be a whole signature in C-family grammars; the identifier is all the Trace needs.
  const identifier = /[A-Za-z_$][\w$]*/.exec(text.replace(/^[^A-Za-z_$]*/, ""))?.[0];
  return identifier ?? "anonymous";
}

// Same traversal as complexity-signals.ts decisionPointCount, split into the two kinds of decision point so the
// Trace can show "1 + 21 + 6".
function decisionPoints(fn: SyntaxNode, profile: LanguageProfile): { branches: number; shortCircuits: number } {
  let branches = 0;
  let shortCircuits = 0;
  const stack: SyntaxNode[] = [fn];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node !== fn && profile.functionNodeTypes.includes(node.type)) continue;
    if (profile.isBranchNode(node)) branches += 1;
    if (profile.isLogicalOperator(node)) shortCircuits += 1;
    for (let i = node.namedChildCount - 1; i >= 0; i--) {
      const child = node.namedChild(i);
      if (child) stack.push(child);
    }
  }
  return { branches, shortCircuits };
}

export function collectTraceEvidence(files: SampledFile[]): TraceEvidence {
  const astFiles = parseFiles(files);
  const functions: FunctionEvidence[] = [];
  const declarations: DeclarationEvidence[] = [];
  const secrets: SecretEvidence = { literalsScanned: 0, literals: [], formatMatches: [], nameMatches: [] };

  for (const file of astFiles) {
    for (const fn of file.root.descendantsOfType(file.profile.functionNodeTypes)) {
      const { branches, shortCircuits } = decisionPoints(fn, file.profile);
      functions.push({ name: nodeName(fn), line: fn.startPosition.row + 1, branches, shortCircuits, cc: 1 + branches + shortCircuits, length: lineSpan(fn) });
    }

    for (const node of namedDescendantsOfType(file.root, [...file.profile.functionNodeTypes, ...file.profile.classNodeTypes])) {
      declarations.push({ name: nodeName(node), line: node.startPosition.row + 1, documented: file.profile.hasLeadingDoc(node) });
    }

    for (const stringNode of file.root.descendantsOfType(file.profile.stringNodeTypes)) {
      const text = stringNode.text;
      const line = stringNode.startPosition.row + 1;
      secrets.literalsScanned += 1;
      for (const { kind, pattern } of CREDENTIAL_PATTERNS) {
        if (pattern.test(text)) secrets.formatMatches.push({ line, kind });
      }
      if (hasCredentialLikeName(stringNode)) secrets.nameMatches.push({ line });
      const inner = text.slice(1, -1);
      if (inner.length >= HIGH_ENTROPY_MIN_LENGTH) {
        const entropy = shannonEntropy(inner);
        secrets.literals.push({ line, length: inner.length, entropy, tested: true, flagged: entropy >= HIGH_ENTROPY_THRESHOLD });
      }
    }
  }

  const { globalCounts, hashesByFile } = collectGrams(files);
  const allHashes = [...hashesByFile.values()].flat();
  let repeated = 0;
  for (const count of globalCounts.values()) if (count > 1) repeated += count;
  const duplication: DuplicationEvidence = {
    windows: allHashes.length,
    repeatedWindows: repeated,
    percent: allHashes.length === 0 ? 0 : (repeated / allHashes.length) * 100,
    windowsHash: `sha256:${createHash("sha256").update(allHashes.join("\n")).digest("hex")}`,
  };

  return { functions, declarations, duplication, secrets };
}
