import type { SampledFile } from "@infra/signals/sample-parser";
import { computeCyclomaticComplexityPerFile } from "@infra/signals/complexity-signals";
import { estimateDuplicationPerFile, computeFunctionLengthPerFile } from "@infra/signals/maintainability-signals";
import { computeArchitectureSignalWithPerFile } from "@infra/signals/architecture-signals";
import type { SecretFinding } from "@infra/signals/security-signals";
import type { OwaspFinding } from "@infra/security/owasp-patterns";
import type { ApiHazardFinding } from "@infra/security/api-hazards";

export interface FileHotspotScore {
  path: string;
  score: number;
  breakdown: {
    complexity: number;
    functionLength: number;
    duplication: number;
    coupling: number;
    security: number;
    architecture: number;
  };
}

// Security and complexity weighted highest: that's where free-text AI
// reasoning adds the most value over what the deterministic static checks
// already report mechanically (duplication/function-length/coupling).
const HOTSPOT_WEIGHTS = {
  complexity: 0.25,
  security: 0.25,
  coupling: 0.15,
  duplication: 0.15,
  functionLength: 0.1,
  architecture: 0.1,
};

function minMaxNormalize(values: Map<string, number>): Map<string, number> {
  const nums = [...values.values()];
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const range = max - min;
  const normalized = new Map<string, number>();
  for (const [key, value] of values) {
    normalized.set(key, range > 0 ? (value - min) / range : 0);
  }
  return normalized;
}

function countByFile(findings: { file: string }[], paths: string[]): Map<string, number> {
  const counts = new Map<string, number>(paths.map((p) => [p, 0]));
  for (const finding of findings) {
    counts.set(finding.file, (counts.get(finding.file) ?? 0) + 1);
  }
  return counts;
}

// Runs on the same sampled files static analysis already processed - no
// second sample. Selects a subset for AI review instead of drawing an
// independent AI-only sample (spec §11/§12: static and AI should share one
// evidence pool).
export function scoreHotspots(
  files: SampledFile[],
  secrets: SecretFinding[],
  owaspFindings: OwaspFinding[],
  apiHazards: ApiHazardFinding[] = []
): FileHotspotScore[] {
  const paths = files.map((f) => f.path);

  const complexity = minMaxNormalize(computeCyclomaticComplexityPerFile(files));
  const functionLength = minMaxNormalize(computeFunctionLengthPerFile(files));
  const duplication = minMaxNormalize(estimateDuplicationPerFile(files));
  const { perFileCoupling } = computeArchitectureSignalWithPerFile(files);
  const coupling = minMaxNormalize(perFileCoupling);
  const security = minMaxNormalize(countByFile([...secrets, ...owaspFindings, ...apiHazards], paths));

  const scores: FileHotspotScore[] = paths.map((path) => {
    const breakdown = {
      complexity: complexity.get(path) ?? 0,
      functionLength: functionLength.get(path) ?? 0,
      duplication: duplication.get(path) ?? 0,
      coupling: coupling.get(path) ?? 0,
      security: security.get(path) ?? 0,
      architecture: coupling.get(path) ?? 0, // no separate architectural-risk signal exists yet - coupling doubles as the proxy
    };
    const score =
      breakdown.complexity * HOTSPOT_WEIGHTS.complexity +
      breakdown.functionLength * HOTSPOT_WEIGHTS.functionLength +
      breakdown.duplication * HOTSPOT_WEIGHTS.duplication +
      breakdown.coupling * HOTSPOT_WEIGHTS.coupling +
      breakdown.security * HOTSPOT_WEIGHTS.security +
      breakdown.architecture * HOTSPOT_WEIGHTS.architecture;
    return { path, score, breakdown };
  });

  return scores.sort((a, b) => b.score - a.score);
}

export function selectHotspotFiles(files: SampledFile[], scores: FileHotspotScore[]): SampledFile[] {
  const count = Math.min(15, Math.max(10, Math.round(files.length * 0.3)));
  const topPaths = new Set(scores.slice(0, count).map((s) => s.path));
  return files.filter((f) => topPaths.has(f.path));
}
