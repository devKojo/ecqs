import crypto from "node:crypto";
import type Parser from "tree-sitter";
import type { SampledFile } from "./sample-parser";
import { parseFiles, lineSpan, average } from "@infra/parsing/ast-utils";

export const KGRAM_SIZE = 8; // tokens per shingle for the duplication scan

export interface MaintainabilitySignal {
  duplicationPercent: number;
  avgFunctionLength: number;
}

function functionLengthsByFile(files: SampledFile[]): Map<string, number[]> {
  const astFiles = parseFiles(files);
  const byFile = new Map<string, number[]>();

  for (const file of astFiles) {
    const lengths = file.root.descendantsOfType(file.profile.functionNodeTypes).map((fn) => lineSpan(fn));
    byFile.set(file.path, lengths);
  }

  return byFile;
}

// Approximate function length by measuring each function node's real line
// span from the AST, uniformly across JS/TS/Python/Java/Go — no more
// brace-depth line scanning.
export function computeAverageFunctionLength(files: SampledFile[]): number {
  return average([...functionLengthsByFile(files).values()].flat());
}

// Per-file average function length. Used by hotspot-scoring.ts; the
// aggregate function above keeps its exact existing signature/callers.
export function computeFunctionLengthPerFile(files: SampledFile[]): Map<string, number> {
  const byFile = functionLengthsByFile(files);
  const result = new Map<string, number>();
  for (const [path, lengths] of byFile) result.set(path, lengths.length > 0 ? average(lengths) : 0);
  return result;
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

// Shared by the aggregate (estimateDuplication) and per-file
// (estimateDuplicationPerFile) variants: one AST walk, grams attributed to
// their originating file as well as counted globally.
export function collectGrams(files: SampledFile[]): { globalCounts: Map<string, number>; hashesByFile: Map<string, string[]> } {
  const astFiles = parseFiles(files);
  const globalCounts = new Map<string, number>();
  const hashesByFile = new Map<string, string[]>();

  for (const file of astFiles) {
    const hashes: string[] = [];
    for (const fn of file.root.descendantsOfType(file.profile.functionNodeTypes)) {
      const tokens = leafTokens(fn);
      for (let i = 0; i + KGRAM_SIZE <= tokens.length; i++) {
        const gram = tokens.slice(i, i + KGRAM_SIZE).join("\u0001");
        const hash = crypto.createHash("sha1").update(gram).digest("hex");
        globalCounts.set(hash, (globalCounts.get(hash) ?? 0) + 1);
        hashes.push(hash);
      }
    }
    hashesByFile.set(file.path, hashes);
  }

  return { globalCounts, hashesByFile };
}

// Type-1/2-ish clone proxy: shingles each function's normalised token stream
// into fixed-size k-grams, hashes them, and reports the percentage of
// k-gram instances that recur elsewhere in the sample. A coarse approximation
// of the spec's token-sequence clone detection (§9.2) — real Type-3 near-miss
// detection would need alignment/edit-distance across shingles, not exact
// hash matches.
export function estimateDuplication(files: SampledFile[]): number {
  const { globalCounts, hashesByFile } = collectGrams(files);
  const totalGrams = [...hashesByFile.values()].reduce((sum, hashes) => sum + hashes.length, 0);
  if (totalGrams === 0) return 0;

  let duplicatedGrams = 0;
  for (const count of globalCounts.values()) {
    if (count > 1) duplicatedGrams += count;
  }

  return (duplicatedGrams / totalGrams) * 100;
}

// Per-file duplication: the share of THIS file's grams that recur anywhere
// in the sample (including in other files) - not a self-contained "% of
// this file duplicated within itself". Used by hotspot-scoring.ts; the
// aggregate function above keeps its exact existing signature/callers.
export function estimateDuplicationPerFile(files: SampledFile[]): Map<string, number> {
  const { globalCounts, hashesByFile } = collectGrams(files);
  const result = new Map<string, number>();
  for (const [path, hashes] of hashesByFile) {
    if (hashes.length === 0) {
      result.set(path, 0);
      continue;
    }
    const duplicated = hashes.filter((h) => (globalCounts.get(h) ?? 0) > 1).length;
    result.set(path, (duplicated / hashes.length) * 100);
  }
  return result;
}

export function computeMaintainabilitySignal(files: SampledFile[]): MaintainabilitySignal {
  return {
    duplicationPercent: estimateDuplication(files),
    avgFunctionLength: computeAverageFunctionLength(files),
  };
}
