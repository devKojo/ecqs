import fs from "node:fs/promises";
import { walkEligibleFiles, type RepoFileMeta } from "./fs-walk";
import { deriveSeed, mulberry32, seededShuffle } from "./seeded-random";
import { SAMPLING_VERSION } from "@shared/pipeline-versions";
import type { SampledFile } from "@infra/signals/sample-parser";

export type SamplingTier = "full" | "representative" | "stratified";

export interface CoverageMetadata {
  totalFiles: number;
  sampledFiles: number;
  totalLOC: number;
  sampledLOC: number;
  fileCoveragePercent: number;
  locCoveragePercent: number;
  samplingMethod: "full" | "stratified-hotspot";
  samplingTier: SamplingTier;
  samplingSeed: string;
  samplingAlgorithmVersion: string;
  languageDistribution: Record<string, number>;
  strataBreakdown: { entryPoints: number; directoryCoverage: number; hotspotPrePass: number; pseudoRandom: number };
  sampleManifest: string[];
}

export interface SamplingResult {
  files: SampledFile[];
  coverage: CoverageMetadata;
  fullFileList: RepoFileMeta[];
}

export interface SampleRepoOptions {
  repoRoot: string;
  commitSha: string;
  /** Sub-project roots (relative to repoRoot) for a detected monorepo. Absent/empty for a normal repo. */
  monorepoProjectPaths?: string[];
  budget?: number;
  perFileByteCap?: number;
}

const DEFAULT_PER_FILE_BYTE_CAP = 20_000;
const FULL_ANALYSIS_THRESHOLD = 40;
const LARGE_REPO_THRESHOLD = 200;

function resolveBudget(totalFiles: number, override?: number): number {
  if (override) return override;
  if (totalFiles <= LARGE_REPO_THRESHOLD) return FULL_ANALYSIS_THRESHOLD;
  return Math.min(60, Math.max(FULL_ANALYSIS_THRESHOLD, Math.round(totalFiles * 0.05)));
}

function containingDir(relPath: string): string {
  const idx = relPath.lastIndexOf("/");
  return idx === -1 ? "." : relPath.slice(0, idx);
}

function pathDepth(relPath: string): number {
  return relPath.split("/").length;
}

function selectEntryPoints(candidates: RepoFileMeta[], count: number): RepoFileMeta[] {
  return candidates
    .filter((f) => f.isEntryPointCandidate)
    .sort((a, b) => pathDepth(a.path) - pathDepth(b.path) || a.path.localeCompare(b.path))
    .slice(0, count);
}

// Round-robins one file per top-level directory (sorted, smallest path
// first within each) instead of a flat alphabetical cut - this is the
// direct fix for one directory (e.g. /admin/*) consuming the whole budget
// while sibling directories (/auth, /payments, /orders) get zero
// representation.
function selectDirectoryCoverage(candidates: RepoFileMeta[], count: number): RepoFileMeta[] {
  const byDir = new Map<string, RepoFileMeta[]>();
  for (const file of candidates) {
    const dir = containingDir(file.path);
    const group = byDir.get(dir) ?? [];
    group.push(file);
    byDir.set(dir, group);
  }
  for (const group of byDir.values()) group.sort((a, b) => a.path.localeCompare(b.path));

  const dirNames = [...byDir.keys()].sort();
  const selected: RepoFileMeta[] = [];
  let anyLeft = true;
  while (selected.length < count && anyLeft) {
    anyLeft = false;
    for (const dir of dirNames) {
      if (selected.length >= count) break;
      const group = byDir.get(dir)!;
      const next = group.shift();
      if (next) {
        selected.push(next);
        anyLeft = true;
      }
    }
  }
  return selected;
}

function selectSizeHotspots(candidates: RepoFileMeta[], count: number): RepoFileMeta[] {
  return candidates.slice().sort((a, b) => b.sizeBytes - a.sizeBytes || a.path.localeCompare(b.path)).slice(0, count);
}

async function countLines(absPath: string): Promise<number> {
  try {
    const content = await fs.readFile(absPath, "utf8");
    return content.split("\n").length;
  } catch {
    return 0;
  }
}

// Deterministic stratified sampling (spec: directory/module coverage +
// entry points + complexity/size hotspots + seeded pseudo-random), replacing
// plain alphabetical `sort | head -n N` truncation. Same commitSha + same
// SAMPLING_VERSION always produces the same sample.
export async function sampleRepository(opts: SampleRepoOptions): Promise<SamplingResult> {
  const perFileByteCap = opts.perFileByteCap ?? DEFAULT_PER_FILE_BYTE_CAP;
  const projectRoots = opts.monorepoProjectPaths?.length ? opts.monorepoProjectPaths : [""];

  const fullFileList = (
    await Promise.all(
      projectRoots.map((sub) => walkEligibleFiles(sub ? `${opts.repoRoot}/${sub}` : opts.repoRoot))
    )
  ).flat();

  const languageDistribution: Record<string, number> = {};
  for (const file of fullFileList) {
    if (file.language) languageDistribution[file.language] = (languageDistribution[file.language] ?? 0) + 1;
  }

  const totalLOC = (await Promise.all(fullFileList.map((f) => countLines(f.absPath)))).reduce((a, b) => a + b, 0);
  const seed = deriveSeed(opts.commitSha, SAMPLING_VERSION);

  let selected: RepoFileMeta[];
  let samplingMethod: CoverageMetadata["samplingMethod"];
  let samplingTier: SamplingTier;
  let strataBreakdown = { entryPoints: 0, directoryCoverage: 0, hotspotPrePass: 0, pseudoRandom: 0 };

  if (fullFileList.length <= FULL_ANALYSIS_THRESHOLD) {
    selected = fullFileList;
    samplingMethod = "full";
    samplingTier = "full";
  } else {
    const budget = resolveBudget(fullFileList.length, opts.budget);
    const entryPointBudget = Math.round(budget * 0.125);
    const dirCoverageBudget = Math.round(budget * 0.375);
    const hotspotBudget = Math.round(budget * 0.25);

    const picked = new Set<string>();
    const remaining = () => fullFileList.filter((f) => !picked.has(f.path));

    const entryPoints = selectEntryPoints(remaining(), entryPointBudget);
    entryPoints.forEach((f) => picked.add(f.path));

    const directoryCoverage = selectDirectoryCoverage(remaining(), dirCoverageBudget);
    directoryCoverage.forEach((f) => picked.add(f.path));

    const hotspotPrePass = selectSizeHotspots(remaining(), hotspotBudget);
    hotspotPrePass.forEach((f) => picked.add(f.path));

    const pseudoRandomBudget = Math.max(0, budget - picked.size);
    const pseudoRandom = seededShuffle(remaining(), mulberry32(seed)).slice(0, pseudoRandomBudget);
    pseudoRandom.forEach((f) => picked.add(f.path));

    strataBreakdown = {
      entryPoints: entryPoints.length,
      directoryCoverage: directoryCoverage.length,
      hotspotPrePass: hotspotPrePass.length,
      pseudoRandom: pseudoRandom.length,
    };
    selected = fullFileList.filter((f) => picked.has(f.path));
    samplingMethod = "stratified-hotspot";
    samplingTier = fullFileList.length <= LARGE_REPO_THRESHOLD ? "representative" : "stratified";
  }

  const files: SampledFile[] = await Promise.all(
    selected.map(async (f) => {
      const raw = await fs.readFile(f.absPath, "utf8").catch(() => "");
      return { path: f.path, content: raw.length > perFileByteCap ? raw.slice(0, perFileByteCap) : raw };
    })
  );
  const sampledLOC = files.reduce((sum, f) => sum + f.content.split("\n").length, 0);

  const coverage: CoverageMetadata = {
    totalFiles: fullFileList.length,
    sampledFiles: selected.length,
    totalLOC,
    sampledLOC,
    fileCoveragePercent: fullFileList.length > 0 ? (selected.length / fullFileList.length) * 100 : 0,
    locCoveragePercent: totalLOC > 0 ? (sampledLOC / totalLOC) * 100 : 0,
    samplingMethod,
    samplingTier,
    samplingSeed: String(seed),
    samplingAlgorithmVersion: SAMPLING_VERSION,
    languageDistribution,
    strataBreakdown,
    sampleManifest: selected.map((f) => f.path).sort(),
  };

  return { files, coverage, fullFileList };
}
