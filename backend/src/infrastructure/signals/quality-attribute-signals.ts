import type { SampledFile } from "./sample-parser";
import type { ManifestMatch } from "@infra/security/osv-client";

// Static proxies for four ISO/IEC 25010 sub-characteristics that had no signal before. Like every ECQS signal they are
// indirect indicators, pattern based and per file, and none of them is part of the ECQS total. A value of null means the
// input gave nothing to evaluate (no markup, no I/O, no manifest), which is different from a clean result.
//
// Every scan here is linear in the input. Patterns such as <img[^>]*> are quadratic on input with many unclosed tags (and
// cubic with two [^>]* in one pattern), and a 200,000-character request could stall the whole API for minutes.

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

const MAX_TAG_CHARS = 2000;
interface Tag {
  name: string;
  attrs: string;
  /** Index just past the closing ">". */
  end: number;
}

function* scanTags(content: string): Generator<Tag> {
  let i = content.indexOf("<");
  while (i !== -1) {
    const head = /^<([A-Za-z][\w:-]*)/.exec(content.slice(i, i + 64));
    if (head) {
      const window = content.slice(i, i + MAX_TAG_CHARS);
      // A ">" that closes an arrow ("=>") belongs to an attribute value, not to the tag.
      let close = window.indexOf(">", head[0].length);
      while (close > 0 && window[close - 1] === "=") close = window.indexOf(">", close + 1);
      const attrs = close === -1 ? null : window.slice(head[0].length, close);
      // Real markup has whitespace, "/" or nothing between the name and the attributes; "i<a;" and "Map<a, b>" do not.
      if (attrs !== null && /^(?:\s|\/|$)/.test(attrs)) yield { name: head[1]!.toLowerCase(), attrs, end: i + close + 1 };
    }
    i = content.indexOf("<", i + 1);
  }
}

const MARKUP_EXTENSION = /\.(?:html?|jsx|tsx|vue|svelte|php)$/i;
const HAS_CLOSING_TAG = /<\/[A-Za-z][\w-]*\s*>|\/>/;
const FORM_CONTROL = new Set(["input", "select", "textarea"]);

// Counts markup patterns that violate widely checked accessibility rules (WCAG 1.1.1, 3.1.1, 4.1.2, 2.1.1). Returns null
// when the file is not markup. An element whose attributes are spread in ({...props}) is skipped: the rule may be met there.
export function countAccessibilityViolations(content: string, path = ""): number | null {
  if (!MARKUP_EXTENSION.test(path) && !HAS_CLOSING_TAG.test(content)) return null;
  let found = false;
  let n = 0;
  for (const t of scanTags(content)) {
    found = true;
    const spread = /\{\s*\.\.\./.test(t.attrs);
    if (t.name === "img" && !spread && !/\balt\s*=/i.test(t.attrs)) n += 1;
    else if (FORM_CONTROL.has(t.name) && !spread) {
      if (/\btype\s*=\s*["']?(?:hidden|submit|button|reset|image)/i.test(t.attrs)) continue;
      if (!/\b(?:aria-label|aria-labelledby|id|title)\s*=/i.test(t.attrs)) n += 1;
    } else if (t.name === "html" && !/\blang\s*=/i.test(t.attrs)) n += 1;
    else if ((t.name === "div" || t.name === "span") && /\bonClick\b/.test(t.attrs) && !/\brole\s*=/i.test(t.attrs)) n += 1;
    else if (t.name === "a" && !spread && !/\b(?:href|to|routerLink|role)\s*=/i.test(t.attrs)) n += 1;
    else if (t.name === "button" && !spread && !/\baria-label(?:ledby)?\s*=/i.test(t.attrs) && /^\s{0,200}<\/button\s*>/i.test(content.slice(t.end, t.end + 220))) n += 1;
  }
  return found ? n : null;
}

const COMMENT_LINE = /^\s*(?:\/\/|#|\*|\/\*)/;
// Comment-only lines are dropped so that "TODO add a timeout" or "// localhost" is not read as code.
function withoutCommentLines(content: string): string {
  return content
    .split("\n")
    .filter((line) => !COMMENT_LINE.test(line))
    .join("\n");
}

// A call such as open( or connect( ends in a non-word character, so the boundary sits before the name, not after it.
const IO_CALL =
  /\b(?:fetch\b|axios\b|XMLHttpRequest\b|requests\.(?:get|post|put|delete|request)\b|urllib\b|http\.(?:get|request)\b|https\.(?:get|request)\b|HttpClient\b|HttpURLConnection\b|fs\.(?:read|write|open|promises)|readFile\b|writeFile\b|createReadStream\b|open\s*\(|connect\s*\(|createConnection\b|subprocess\b|os\.Open\b|http\.Get\b|ioutil\b|curl_exec\b|file_get_contents\b|fopen\b)/;
const RECOVERY_CONSTRUCT = /\b(?:retry|retries|backoff|timeout|timeouts|AbortController|AbortSignal|finally|defer|__exit__|using\s*\(|try-with|\.close\s*\(|\.dispose\s*\(|WithTimeout|setTimeout|with\s+[\w.]+\s*\()/i;

export function recoverabilityCoverage(files: SampledFile[]): number | null {
  const code = files.map((f) => withoutCommentLines(f.content));
  const ioFiles = code.filter((c) => IO_CALL.test(c));
  if (ioFiles.length === 0) return null;
  return (ioFiles.filter((c) => RECOVERY_CONSTRUCT.test(c)).length / ioFiles.length) * 100;
}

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

// Exactly one version: 1.2.3, v1.2.3, 1.2.3-beta.1, or an npm alias pointing at one. Ranges, tags, URLs and workspaces are not.
const PINNED_NPM = /^(?:npm:[^@\s]+@)?v?\d+\.\d+\.\d+(?:[-+][\w.+-]*)?$/;

// For a dependency manifest: the share of declared dependencies pinned to one exact version, the reproducibility half of
// Installability. A lockfile cannot be seen in a single input, so it is not part of the value.
export function manifestPinnedPercent(content: string, manifest: ManifestMatch | null): number | null {
  if (!manifest) return null;
  if (manifest.ecosystem === "npm") {
    try {
      const parsed = JSON.parse(content) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
      const versions = Object.values({ ...parsed.dependencies, ...parsed.devDependencies }).map(String);
      if (versions.length === 0) return null;
      return (versions.filter((v) => PINNED_NPM.test(v.trim())).length / versions.length) * 100;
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
  const counts = files.map((f) => countAccessibilityViolations(f.content, f.path));
  const markupFound = counts.some((c) => c !== null);
  return {
    accessibilityViolationCount: markupFound ? counts.reduce<number>((sum, c) => sum + (c ?? 0), 0) : null,
    recoverabilityCoveragePercent: recoverabilityCoverage(files),
    hardcodedEnvironmentCount: countEnvironmentAssumptions(files),
    installabilityPinnedPercent: manifestPinnedPercent(code, manifest),
  };
}
