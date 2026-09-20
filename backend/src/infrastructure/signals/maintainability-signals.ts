import crypto from "node:crypto";
import type { SampledFile } from "./sample-parser";
import { languageForPath } from "./sample-parser";

const FUNCTION_START = /^\s*(export\s+)?(default\s+)?(async\s+)?function\s+\w|=>\s*\{?\s*$/;
const MIN_LINE_LENGTH = 8; // ignore trivial lines (braces, blank) when hashing for duplication

export interface MaintainabilitySignal {
  duplicationPercent: number;
  avgFunctionLength: number;
}

// Type-1/2-ish clone proxy: hashes normalised (whitespace-collapsed) lines
// across all sampled files and reports the percentage of lines that recur
// verbatim (after normalisation) elsewhere in the sample. This is a coarse
// line-level approximation of the spec's token-sequence clone detection
// (§9.2), not true Type-1/2/3 clone detection.
export function estimateDuplication(files: SampledFile[]): number {
  const lineHashCounts = new Map<string, number>();
  let totalSignificantLines = 0;

  for (const file of files) {
    for (const rawLine of file.content.split("\n")) {
      const normalised = rawLine.trim().replace(/\s+/g, " ");
      if (normalised.length < MIN_LINE_LENGTH) continue;
      totalSignificantLines += 1;
      const hash = crypto.createHash("sha1").update(normalised).digest("hex");
      lineHashCounts.set(hash, (lineHashCounts.get(hash) ?? 0) + 1);
    }
  }

  if (totalSignificantLines === 0) return 0;

  let duplicatedLines = 0;
  for (const count of lineHashCounts.values()) {
    if (count > 1) duplicatedLines += count;
  }

  return (duplicatedLines / totalSignificantLines) * 100;
}

// Approximate function length by measuring from a detected function opener
// to the point brace depth returns to its starting level. JS/TS-focused.
export function computeAverageFunctionLength(files: SampledFile[]): number {
  const lengths: number[] = [];

  for (const file of files) {
    if (!languageForPath(file.path)) continue;
    const lines = file.content.split("\n");

    for (let i = 0; i < lines.length; i++) {
      if (!FUNCTION_START.test(lines[i]!)) continue;

      let depth = 0;
      let opened = false;
      let end = i;
      for (let j = i; j < lines.length && j < i + 500; j++) {
        for (const ch of lines[j]!) {
          if (ch === "{") {
            depth += 1;
            opened = true;
          } else if (ch === "}") {
            depth -= 1;
          }
        }
        end = j;
        if (opened && depth <= 0) break;
      }
      lengths.push(end - i + 1);
    }
  }

  if (lengths.length === 0) return 0;
  return lengths.reduce((sum, n) => sum + n, 0) / lengths.length;
}

export function computeMaintainabilitySignal(files: SampledFile[]): MaintainabilitySignal {
  return {
    duplicationPercent: estimateDuplication(files),
    avgFunctionLength: computeAverageFunctionLength(files),
  };
}
