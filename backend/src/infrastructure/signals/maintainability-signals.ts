import crypto from "node:crypto";
import type Parser from "tree-sitter";
import type { SampledFile } from "./sample-parser";
import { parseFiles, lineSpan, average } from "@infra/parsing/ast-utils";

const KGRAM_SIZE = 8; // tokens per shingle for the duplication scan

export interface MaintainabilitySignal {
  duplicationPercent: number;
  avgFunctionLength: number;
}

// Approximate function length by measuring each function node's real line
// span from the AST, uniformly across JS/TS/Python/Java/Go — no more
// brace-depth line scanning.
export function computeAverageFunctionLength(files: SampledFile[]): number {
  const astFiles = parseFiles(files);
  const lengths: number[] = [];

  for (const file of astFiles) {
    for (const fn of file.root.descendantsOfType(file.profile.functionNodeTypes)) {
      lengths.push(lineSpan(fn));
    }
  }

  return average(lengths);
}

// Normalises a leaf token to a category that survives renaming/relitting, so
// two functions differing only in identifier/literal names still shingle
// identically — a lightweight move toward the spec's Type-2 clone detection
// (still not full Type-3 near-miss detection, which needs edit-distance
// alignment across shingles, not just exact-match counting).
function normaliseLeaf(node: Parser.SyntaxNode): string {
  if (!node.isNamed) return node.text;
  if (node.type.includes("identifier")) return "ID";
  if (node.type.includes("literal") || node.type === "string" || node.type === "number" || node.type === "integer") return "LIT";
  return node.type;
}

function leafTokens(node: Parser.SyntaxNode): string[] {
  if (node.childCount === 0) return [normaliseLeaf(node)];
  const tokens: string[] = [];
  for (let i = 0; i < node.childCount; i++) {
    const child = node.child(i);
    if (child) tokens.push(...leafTokens(child));
  }
  return tokens;
}

// Type-1/2-ish clone proxy: shingles each function's normalised token stream
// into fixed-size k-grams, hashes them, and reports the percentage of
// k-gram instances that recur elsewhere in the sample. A coarse approximation
// of the spec's token-sequence clone detection (§9.2) — real Type-3 near-miss
// detection would need alignment/edit-distance across shingles, not exact
// hash matches.
export function estimateDuplication(files: SampledFile[]): number {
  const astFiles = parseFiles(files);
  const gramCounts = new Map<string, number>();
  let totalGrams = 0;

  for (const file of astFiles) {
    for (const fn of file.root.descendantsOfType(file.profile.functionNodeTypes)) {
      const tokens = leafTokens(fn);
      for (let i = 0; i + KGRAM_SIZE <= tokens.length; i++) {
        const gram = tokens.slice(i, i + KGRAM_SIZE).join("\u0001");
        const hash = crypto.createHash("sha1").update(gram).digest("hex");
        gramCounts.set(hash, (gramCounts.get(hash) ?? 0) + 1);
        totalGrams += 1;
      }
    }
  }

  if (totalGrams === 0) return 0;

  let duplicatedGrams = 0;
  for (const count of gramCounts.values()) {
    if (count > 1) duplicatedGrams += count;
  }

  return (duplicatedGrams / totalGrams) * 100;
}

export function computeMaintainabilitySignal(files: SampledFile[]): MaintainabilitySignal {
  return {
    duplicationPercent: estimateDuplication(files),
    avgFunctionLength: computeAverageFunctionLength(files),
  };
}
