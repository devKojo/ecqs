import type { SampledFile } from "./sample-parser";
import { parseFiles, lineSpan, average, namedDescendantsOfType } from "@infra/parsing/ast-utils";

export interface ArchitectureSignal {
  avgAfferentCoupling: number; // Ca — how many files depend on a given file
  avgEfferentCoupling: number; // Ce — how many files a given file depends on
  godClassCandidates: number; // LOC > 500 AND method count > 20 (WMC not computed without a full CFG walk)
  circularDependencyCount: number; // number of circular-dependency clusters (Tarjan SCCs of size > 1)
}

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

// Tarjan's strongly-connected-components algorithm over the sampled-file
// import graph — replaces the previous "check every mutual pair" 2-node
// approximation with the spec's full SCC-based circular-dependency detection
// (§9.2), still scoped to the sampled file set rather than the whole repo.
function countCircularDependencyClusters(dependsOn: Map<string, Set<string>>): number {
  let index = 0;
  const indices = new Map<string, number>();
  const lowlinks = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  let sccClusters = 0;

  function strongconnect(node: string) {
    indices.set(node, index);
    lowlinks.set(node, index);
    index += 1;
    stack.push(node);
    onStack.add(node);

    for (const target of dependsOn.get(node) ?? []) {
      if (!indices.has(target)) {
        strongconnect(target);
        lowlinks.set(node, Math.min(lowlinks.get(node)!, lowlinks.get(target)!));
      } else if (onStack.has(target)) {
        lowlinks.set(node, Math.min(lowlinks.get(node)!, indices.get(target)!));
      }
    }

    if (lowlinks.get(node) === indices.get(node)) {
      let sccSize = 0;
      let member: string;
      do {
        member = stack.pop()!;
        onStack.delete(member);
        sccSize += 1;
      } while (member !== node);
      if (sccSize > 1) sccClusters += 1;
    }
  }

  for (const node of dependsOn.keys()) {
    if (!indices.has(node)) strongconnect(node);
  }

  return sccClusters;
}

// Import-graph coupling limited to the sampled file set (not the whole
// repository) — a directional approximation of Ca/Ce (spec §9.2). Only
// JS/TS/Python imports resolve to a coupling edge here: Java/Go imports are
// absolute package paths that don't map onto a sampled file path, so those
// languages report zero coupling by design (LanguageProfile.resolveImportTarget
// returns null for them).
export function computeArchitectureSignal(files: SampledFile[]): ArchitectureSignal {
  const astFiles = parseFiles(files);
  const filePaths = new Set(astFiles.map((f) => f.path));
  const dependsOn = new Map<string, Set<string>>();

  for (const file of astFiles) {
    const targets = new Set<string>();
    for (const importNode of file.root.descendantsOfType(file.profile.importNodeTypes)) {
      const target = file.profile.resolveImportTarget(importNode);
      if (!target) continue;
      const resolved = resolveRelativeImport(file.path, target);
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

  let godClassCandidates = 0;
  for (const file of astFiles) {
    for (const cls of namedDescendantsOfType(file.root, file.profile.classNodeTypes)) {
      const methodCount = cls.descendantsOfType(file.profile.methodNodeTypes).length;
      if (lineSpan(cls) > 500 && methodCount > 20) godClassCandidates += 1;
    }
  }

  return {
    avgAfferentCoupling: average([...afferentCounts.values()]),
    avgEfferentCoupling: average(efferentCounts),
    godClassCandidates,
    circularDependencyCount: countCircularDependencyClusters(dependsOn),
  };
}
