import type { SampledFile } from "./sample-parser";
import { languageForPath } from "./sample-parser";

const IMPORT_PATTERN = /^\s*import\s+(?:[\s\S]*?from\s+)?["'](\.[^"']+)["']/;
const METHOD_PATTERN = /^\s*(?:public\s+|private\s+|protected\s+|async\s+|static\s+)*\w+\s*\([^)]*\)\s*\{/;
const CLASS_PATTERN = /^\s*(export\s+)?(default\s+)?class\s+\w/;

function resolveRelativeImport(fromPath: string, importSpecifier: string): string {
  const fromDir = fromPath.split("/").slice(0, -1);
  const parts = importSpecifier.split("/");
  const stack = [...fromDir];
  for (const part of parts) {
    if (part === "." || part === "") continue;
    if (part === "..") stack.pop();
    else stack.push(part);
  }
  return stack.join("/");
}

export interface ArchitectureSignal {
  avgAfferentCoupling: number; // Ca — how many files depend on a given file
  avgEfferentCoupling: number; // Ce — how many files a given file depends on
  godClassCandidates: number; // LOC > 500 AND method count > 20 (WMC not computed without full CFG walk)
  circularDependencyCount: number;
}

// Import-graph coupling limited to the sampled file set (not the whole
// repository) — a directional approximation of Ca/Ce (spec §9.2), and a
// Tarjan-lite 2-cycle check for direct mutual imports (spec's full SCC
// algorithm requires the complete dependency graph, which the sample doesn't
// have).
export function computeArchitectureSignal(files: SampledFile[]): ArchitectureSignal {
  const filePaths = new Set(files.map((f) => f.path));
  const dependsOn = new Map<string, Set<string>>();

  for (const file of files) {
    const targets = new Set<string>();
    for (const line of file.content.split("\n")) {
      const match = IMPORT_PATTERN.exec(line);
      if (!match) continue;
      const resolved = resolveRelativeImport(file.path, match[1]!);
      const candidate = [...filePaths].find((p) => p === resolved || p.startsWith(`${resolved}.`) || p === `${resolved}/index.ts`);
      if (candidate) targets.add(candidate);
    }
    dependsOn.set(file.path, targets);
  }

  const efferentCounts = [...dependsOn.values()].map((set) => set.size);
  const afferentCounts = new Map<string, number>();
  for (const targets of dependsOn.values()) {
    for (const target of targets) afferentCounts.set(target, (afferentCounts.get(target) ?? 0) + 1);
  }

  let circularDependencyCount = 0;
  const checked = new Set<string>();
  for (const [file, targets] of dependsOn) {
    for (const target of targets) {
      const key = [file, target].sort().join("::");
      if (checked.has(key)) continue;
      checked.add(key);
      if (dependsOn.get(target)?.has(file)) circularDependencyCount += 1;
    }
  }

  let godClassCandidates = 0;
  for (const file of files) {
    if (!languageForPath(file.path)) continue;
    const lines = file.content.split("\n");
    const hasClass = lines.some((l) => CLASS_PATTERN.test(l));
    if (!hasClass) continue;
    const methodCount = lines.filter((l) => METHOD_PATTERN.test(l)).length;
    if (lines.length > 500 && methodCount > 20) godClassCandidates += 1;
  }

  const avg = (values: number[]) => (values.length === 0 ? 0 : values.reduce((s, v) => s + v, 0) / values.length);

  return {
    avgAfferentCoupling: avg([...afferentCounts.values()]),
    avgEfferentCoupling: avg(efferentCounts),
    godClassCandidates,
    circularDependencyCount,
  };
}
