import type { SampledFile } from "./sample-parser";
import type { ManifestMatch } from "@infra/security/osv-client";

// Static proxies for four ISO/IEC 25010 sub-characteristics that had no signal before. Like every ECQS signal they are
// indirect indicators, pattern based and per file, and none of them is part of the ECQS total. A value of null means the
// input gave nothing to evaluate (no markup, no I/O, no manifest), which is different from a clean result.

export interface QualityAttributeSignals {
  /** Usability > Accessibility: markup patterns that break common accessibility rules. null when there is no markup. */
  accessibilityViolationCount: number | null;
  /** Reliability > Recoverability: share of I/O-doing files that contain a retry, timeout or cleanup construct. null when no file does I/O. */
  recoverabilityCoveragePercent: number | null;
  /** Portability > Adaptability: hard-coded environment assumptions (localhost, absolute paths, fixed ports). */
  hardcodedEnvironmentCount: number;
  /** Portability > Installability: share of declared dependencies pinned to an exact version. null when the input is not a manifest. */
  installabilityPinnedPercent: number | null;
}

const MARKUP_PRESENT = /<(?:img|input|button|a|html|form|select|textarea|div|span)\b/i;
const TAG = (name: string) => new RegExp(`<${name}\\b([^>]*)>`, "gi");

// Counts markup patterns that violate widely checked accessibility rules (WCAG 1.1.1, 3.1.1, 4.1.2, 2.1.1). Only element
// attributes are inspected, so a label that sits in another element (<label for>) is accepted through the id check.
export function countAccessibilityViolations(content: string): number | null {
  if (!MARKUP_PRESENT.test(content)) return null;
  let n = 0;
  for (const m of content.matchAll(TAG("img"))) if (!/\balt\s*=/i.test(m[1]!)) n += 1;
  for (const m of content.matchAll(TAG("(?:input|select|textarea)"))) {
    const attrs = m[1]!;
    if (/\btype\s*=\s*["']?(?:hidden|submit|button|reset|image)/i.test(attrs)) continue;
    if (!/\b(?:aria-label|aria-labelledby|id|title)\s*=/i.test(attrs)) n += 1;
  }
  for (const m of content.matchAll(/<html\b([^>]*)>/gi)) if (!/\blang\s*=/i.test(m[1]!)) n += 1;
  for (const m of content.matchAll(/<(?:div|span)\b([^>]*\bonClick\b[^>]*)>/g)) if (!/\brole\s*=/i.test(m[1]!)) n += 1;
  for (const m of content.matchAll(TAG("a"))) if (!/\b(?:href|to|routerLink)\s*=/i.test(m[1]!) && !/\brole\s*=/i.test(m[1]!)) n += 1;
  for (const m of content.matchAll(/<button\b([^>]*)>\s*<\/button>/gi)) if (!/\baria-label(?:ledby)?\s*=/i.test(m[1]!)) n += 1;
  return n;
}

const IO_CALL = /\b(?:fetch|axios|XMLHttpRequest|requests\.(?:get|post|put|delete|request)|urllib|http\.(?:get|request)|https\.(?:get|request)|HttpClient|HttpURLConnection|fs\.(?:read|write|open|promises)|readFile|writeFile|createReadStream|open\s*\(|connect\s*\(|createConnection|subprocess|os\.Open|http\.Get|ioutil|curl_exec|file_get_contents|fopen)\b/;
const RECOVERY_CONSTRUCT = /\b(?:retry|retries|backoff|timeout|timeouts|AbortController|AbortSignal|finally|defer|__exit__|using\s*\(|try-with|\.close\s*\(|\.dispose\s*\(|WithTimeout|setTimeout|with\s+[\w.]+\s*\()/i;

export function recoverabilityCoverage(files: SampledFile[]): number | null {
  const ioFiles = files.filter((f) => IO_CALL.test(f.content));
  if (ioFiles.length === 0) return null;
  return (ioFiles.filter((f) => RECOVERY_CONSTRUCT.test(f.content)).length / ioFiles.length) * 100;
}

const COMMENT_LINE = /^\s*(?:\/\/|#|\*|\/\*)/;
const ENV_ASSUMPTION = [
  /\b(?:localhost|127\.0\.0\.1|0\.0\.0\.0)\b/,
  /["'`](?:[A-Za-z]:\\\\?|\/(?:home|usr|var|etc|opt|Users|mnt)\/)[^"'`\n]*["'`]/,
  /\.listen\s*\(\s*\d{2,5}\b/,
];

export function countEnvironmentAssumptions(files: SampledFile[]): number {
  let n = 0;
  for (const f of files) {
    for (const line of f.content.split("\n")) {
      if (COMMENT_LINE.test(line)) continue;
      if (ENV_ASSUMPTION.some((re) => re.test(line))) n += 1;
    }
  }
  return n;
}

const UNPINNED_NPM = /^(?:[\^~*<>=]|latest$|x$|\d+\.x|git|http|file:|workspace:|$)/i;

// For a dependency manifest: the share of declared dependencies pinned to one exact version, the reproducibility half of
// Installability. A lockfile cannot be seen in a single input, so it is not part of the value.
export function manifestPinnedPercent(content: string, manifest: ManifestMatch | null): number | null {
  if (!manifest) return null;
  if (manifest.ecosystem === "npm") {
    try {
      const parsed = JSON.parse(content) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
      const versions = Object.values({ ...parsed.dependencies, ...parsed.devDependencies }).map(String);
      if (versions.length === 0) return null;
      return (versions.filter((v) => !UNPINNED_NPM.test(v.trim())).length / versions.length) * 100;
    } catch {
      return null;
    }
  }
  if (manifest.ecosystem === "PyPI") {
    const lines = content.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#") && !l.startsWith("-"));
    if (lines.length === 0) return null;
    return (lines.filter((l) => /^[A-Za-z0-9_.-]+(?:\[[^\]]*\])?\s*==/.test(l)).length / lines.length) * 100;
  }
  if (manifest.entries.length === 0) return null;
  // Go modules and resolved Maven/NuGet versions are exact unless written as a range.
  return (manifest.entries.filter((e) => !/[[\](),*]/.test(e.version)).length / manifest.entries.length) * 100;
}

export function computeQualityAttributeSignals(files: SampledFile[], code: string, manifest: ManifestMatch | null): QualityAttributeSignals {
  const counts = files.map((f) => countAccessibilityViolations(f.content));
  const markupFound = counts.some((c) => c !== null);
  return {
    accessibilityViolationCount: markupFound ? counts.reduce<number>((sum, c) => sum + (c ?? 0), 0) : null,
    recoverabilityCoveragePercent: recoverabilityCoverage(files),
    hardcodedEnvironmentCount: countEnvironmentAssumptions(files),
    installabilityPinnedPercent: manifestPinnedPercent(code, manifest),
  };
}
