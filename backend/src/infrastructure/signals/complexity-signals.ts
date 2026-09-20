import type Parser from "tree-sitter";
import type { SampledFile } from "./sample-parser";
import { parseFiles, average } from "@infra/parsing/ast-utils";
import type { LanguageProfile } from "@infra/parsing/language-profiles";

export interface PerformanceSignal {
  avgCyclomaticComplexity: number;
  maxCyclomaticComplexity: number;
  functionsOverThreshold: number; // > 15 (spec §9.1 warning threshold)
}

// Decision points strictly within `fn`'s own body — traversal stops at (does
// not descend into) any nested function, so an inner function's branches are
// attributed to its own complexity score, not its enclosing function's.
function decisionPointCount(fn: Parser.SyntaxNode, profile: LanguageProfile): number {
  let count = 0;
  const stack: Parser.SyntaxNode[] = [fn];

  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node !== fn && profile.functionNodeTypes.includes(node.type)) continue; // nested function: its own subtree, don't descend

    if (profile.isBranchNode(node) || profile.isLogicalOperator(node)) count += 1;

    for (let i = node.namedChildCount - 1; i >= 0; i--) {
      const child = node.namedChild(i);
      if (child) stack.push(child);
    }
  }

  return count;
}

// Real CFG-proxy cyclomatic complexity (spec §9.1's `CC = E - N + 2P`,
// computed here as the standard `1 + decision points` form): for every
// function node, count branch/short-circuit-logical-operator nodes in its own
// subtree via the language's LanguageProfile, uniformly across
// JS/TS/Python/Java/Go.
export function computeCyclomaticComplexity(files: SampledFile[]): PerformanceSignal {
  const astFiles = parseFiles(files);
  const complexities: number[] = [];

  for (const file of astFiles) {
    const functionNodes = file.root.descendantsOfType(file.profile.functionNodeTypes);
    for (const fn of functionNodes) {
      complexities.push(1 + decisionPointCount(fn, file.profile));
    }
  }

  if (complexities.length === 0) {
    return { avgCyclomaticComplexity: 0, maxCyclomaticComplexity: 0, functionsOverThreshold: 0 };
  }

  return {
    avgCyclomaticComplexity: average(complexities),
    maxCyclomaticComplexity: Math.max(...complexities),
    functionsOverThreshold: complexities.filter((c) => c > 15).length,
  };
}
