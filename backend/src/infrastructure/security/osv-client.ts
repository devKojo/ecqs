const OSV_BATCH_URL = "https://api.osv.dev/v1/querybatch";
const OSV_VULN_URL = "https://api.osv.dev/v1/vulns/";
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_DETAIL_LOOKUPS = 200; // cap on unique vuln IDs to fetch full details for, per analysis
const MAX_MANIFEST_ENTRIES = 100; // batch size cap, mirrors other sandboxed extraction caps in this codebase

export interface DependencyVulnerability {
  id: string;
  summary: string;
  severity: string;
}

// The ecosystem names OSV.dev expects on a query - one per manifest format
// this app recognises, covering every language the static/tree-sitter
// signal extractors already parse (JS/TS via npm, Python via PyPI, Java via
// Maven, Go via Go modules, C# via NuGet). C and C++ have no single
// standard manifest format OSV recognises as an ecosystem (Conan/vcpkg
// aren't OSV ecosystems), so there is no dependency-CVE check for them.
export type ManifestEcosystem = "npm" | "PyPI" | "Maven" | "Go" | "NuGet";

export interface DependencyVulnerabilityResult {
  package: string;
  version: string;
  ecosystem: ManifestEcosystem;
  vulnerabilities: DependencyVulnerability[];
}

export interface ManifestEntry {
  name: string;
  version: string;
}

export interface ManifestMatch {
  ecosystem: ManifestEcosystem;
  entries: ManifestEntry[];
}

// Display-only ("*.csproj" for NuGet doesn't have one fixed name like the
// others - the actual match logic for it lives in MANIFEST_PARSERS below).
export const MANIFEST_FILENAMES: Record<ManifestEcosystem, string> = {
  npm: "package.json",
  PyPI: "requirements.txt",
  Maven: "pom.xml",
  Go: "go.mod",
  NuGet: "*.csproj",
};

function stripVersionRange(version: string): string {
  return version.replace(/^[\^~>=<]+/, "").trim();
}

function matchesFilename(filename: string | undefined, name: string): boolean {
  return filename === name || (filename?.endsWith(`/${name}`) ?? false);
}

function matchesExtension(filename: string | undefined, extension: string): boolean {
  return filename?.toLowerCase().endsWith(extension) ?? false;
}

interface NpmManifestShape {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

function parseNpmManifest(content: string): ManifestEntry[] | null {
  let manifest: NpmManifestShape;
  try {
    manifest = JSON.parse(content);
  } catch {
    return null;
  }
  if (typeof manifest !== "object" || manifest === null) return null;
  if (!("dependencies" in manifest) && !("devDependencies" in manifest)) return null;

  const deps = { ...manifest.dependencies, ...manifest.devDependencies };
  return Object.entries(deps).map(([name, version]) => ({ name, version: stripVersionRange(version) }));
}

// requirements.txt: one requirement per line, e.g. "flask==2.0.1". Skips
// comments, blank lines, and non-pinned lines (options like `-r other.txt`,
// editable/VCS installs, or a bare package name with no version) since OSV
// needs a concrete version to query against.
const PYTHON_REQUIREMENT_LINE = /^([A-Za-z0-9_.-]+)\s*==\s*([A-Za-z0-9_.!+-]+)/;

function parsePythonRequirements(content: string): ManifestEntry[] | null {
  const lines = content.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  if (lines.length === 0) return null;

  const entries: ManifestEntry[] = [];
  for (const line of lines) {
    const match = PYTHON_REQUIREMENT_LINE.exec(line);
    if (match) entries.push({ name: match[1]!, version: match[2]! });
  }
  // Require most lines to be recognisable requirement pins before treating
  // this as a manifest at all - otherwise arbitrary text with an occasional
  // "a==b"-shaped substring would false-positive as a Python project.
  return entries.length > 0 && entries.length >= lines.length / 2 ? entries : null;
}

// go.mod: a top-level `module` declaration plus `require` directives, either
// a single line (`require golang.org/x/text v0.3.0`) or a `require (...)`
// block with one "path version" pair per line.
function parseGoMod(content: string): ManifestEntry[] | null {
  if (!/^module\s+\S+/m.test(content)) return null;

  const entries: ManifestEntry[] = [];
  const blockMatch = /require\s*\(([\s\S]*?)\)/.exec(content);
  const REQUIRE_LINE = /^\s*([^\s]+)\s+(v[\w.+-]+)/;
  if (blockMatch) {
    for (const line of blockMatch[1]!.split("\n")) {
      const m = REQUIRE_LINE.exec(line.replace(/\/\/.*$/, ""));
      if (m) entries.push({ name: m[1]!, version: m[2]! });
    }
  }
  for (const line of content.split("\n")) {
    const m = /^require\s+([^\s]+)\s+(v[\w.+-]+)/.exec(line);
    if (m) entries.push({ name: m[1]!, version: m[2]! });
  }
  return entries.length > 0 ? entries : null;
}

// pom.xml: extracts groupId/artifactId/version triples from each
// <dependency> block. OSV's Maven package name is "groupId:artifactId".
// Regex rather than a full XML parser - this app has no XML dependency
// today and pom.xml's <dependency> shape is simple/well-known enough that
// a scoped regex is proportionate to the rest of this file's approach.
function parseMavenPom(content: string): ManifestEntry[] | null {
  if (!/<project[\s>]/.test(content) || !/<dependenc(y|ies)>/.test(content)) return null;

  const entries: ManifestEntry[] = [];
  const DEPENDENCY_BLOCK = /<dependency>([\s\S]*?)<\/dependency>/g;
  let block: RegExpExecArray | null;
  while ((block = DEPENDENCY_BLOCK.exec(content))) {
    const body = block[1]!;
    const groupId = /<groupId>(.*?)<\/groupId>/.exec(body)?.[1];
    const artifactId = /<artifactId>(.*?)<\/artifactId>/.exec(body)?.[1];
    const version = /<version>(.*?)<\/version>/.exec(body)?.[1];
    if (groupId && artifactId && version && !version.includes("${")) {
      entries.push({ name: `${groupId.trim()}:${artifactId.trim()}`, version: version.trim() });
    }
  }
  return entries.length > 0 ? entries : null;
}

// .csproj: extracts <PackageReference Include="Name" Version="1.2.3" />
// (self-closing) and the equivalent child-element form
// (<PackageReference Include="Name"><Version>1.2.3</Version></PackageReference>).
// OSV's NuGet package name is just the package ID.
function parseCsproj(content: string): ManifestEntry[] | null {
  if (!/<Project[\s>]/.test(content) || !/<PackageReference[\s>]/.test(content)) return null;

  const entries: ManifestEntry[] = [];
  const REFERENCE_BLOCK = /<PackageReference\b([^>]*?)(?:\/>|>([\s\S]*?)<\/PackageReference>)/g;
  let block: RegExpExecArray | null;
  while ((block = REFERENCE_BLOCK.exec(content))) {
    const [, attrs, body] = block;
    const name = /Include\s*=\s*"([^"]+)"/.exec(attrs!)?.[1];
    const version = /Version\s*=\s*"([^"]+)"/.exec(attrs!)?.[1] ?? /<Version>(.*?)<\/Version>/.exec(body ?? "")?.[1];
    if (name && version) entries.push({ name, version: version.trim() });
  }
  return entries.length > 0 ? entries : null;
}

const MANIFEST_PARSERS: { ecosystem: ManifestEcosystem; parse: (content: string) => ManifestEntry[] | null; matchesFilename: (filename: string | undefined) => boolean }[] = [
  { ecosystem: "npm", parse: parseNpmManifest, matchesFilename: (f) => matchesFilename(f, MANIFEST_FILENAMES.npm) },
  { ecosystem: "Go", parse: parseGoMod, matchesFilename: (f) => matchesFilename(f, MANIFEST_FILENAMES.Go) },
  { ecosystem: "Maven", parse: parseMavenPom, matchesFilename: (f) => matchesFilename(f, MANIFEST_FILENAMES.Maven) },
  { ecosystem: "PyPI", parse: parsePythonRequirements, matchesFilename: (f) => matchesFilename(f, MANIFEST_FILENAMES.PyPI) },
  { ecosystem: "NuGet", parse: parseCsproj, matchesFilename: (f) => matchesExtension(f, ".csproj") },
];

// Filename match covers the common case (a real manifest pasted/uploaded
// with its real name), but a user who pastes manifest content without
// renaming the source shouldn't silently skip the CVE check - so this also
// recognises each format by content shape regardless of what the file is
// called. Filename match is tried first and, when it matches a known
// manifest name, only that ecosystem's parser runs (so a same-named file
// with malformed content is reported as "not a manifest" rather than
// falling through to a different ecosystem's looser heuristic).
export function detectManifest(content: string, filename?: string): ManifestMatch | null {
  for (const { ecosystem, parse, matchesFilename: matches } of MANIFEST_PARSERS) {
    if (matches(filename)) {
      const entries = parse(content);
      return entries ? { ecosystem, entries } : null;
    }
  }
  for (const { ecosystem, parse } of MANIFEST_PARSERS) {
    const entries = parse(content);
    if (entries) return { ecosystem, entries };
  }
  return null;
}

function extractSeverity(vuln: { database_specific?: { severity?: string }; severity?: { type: string; score: string }[] }): string {
  if (vuln.database_specific?.severity) return vuln.database_specific.severity;
  if (vuln.severity && vuln.severity.length > 0) return vuln.severity[0]!.score;
  return "UNKNOWN";
}

interface OsvVulnDetail {
  id: string;
  summary?: string;
  aliases?: string[];
  database_specific?: { severity?: string };
  severity?: { type: string; score: string }[];
}

interface VulnDetail {
  summary: string;
  severity: string;
  aliases: string[];
}

// The batch endpoint only returns {id, modified} per vuln - no severity or
// summary. Those live on the full vuln record, so fetch each unique ID
// individually to fill them in. A failed lookup degrades to UNKNOWN/empty
// for that one vuln rather than failing the whole dependency check.
async function fetchVulnDetails(ids: string[]): Promise<Map<string, VulnDetail>> {
  const details = new Map<string, VulnDetail>();
  const uniqueIds = [...new Set(ids)].slice(0, MAX_DETAIL_LOOKUPS);

  await Promise.all(
    uniqueIds.map(async (id) => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      try {
        const response = await fetch(`${OSV_VULN_URL}${id}`, { signal: controller.signal });
        if (!response.ok) return;
        const vuln = (await response.json()) as OsvVulnDetail;
        details.set(id, { summary: vuln.summary ?? "", severity: extractSeverity(vuln), aliases: vuln.aliases ?? [] });
      } catch {
        // leave this id out of the map - callers fall back to UNKNOWN/empty
      } finally {
        clearTimeout(timeout);
      }
    }),
  );

  return details;
}

// OSV records the same underlying vulnerability under multiple database IDs
// (e.g. a PYSEC-* Python advisory and its GHSA-* equivalent both showing up
// in one querybatch response), linked via each record's `aliases` field.
// Left undeduplicated, that looks like two findings for one bug - and the
// non-GHSA alias frequently carries no severity of its own, showing up as
// an "UNKNOWN"-severity duplicate right next to the real one. Groups vuln
// IDs that alias each other (within this one package's vuln list) and keeps
// a single representative per group: prefer one with real severity data,
// and among those prefer a GHSA ID since GitHub's advisories are the most
// consistently populated source OSV aggregates from.
function dedupeAliasedVulns(vulnIds: string[], details: Map<string, VulnDetail>): string[] {
  const idSet = new Set(vulnIds);
  const parent = new Map(vulnIds.map((id) => [id, id]));
  function find(id: string): string {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root)!;
    return root;
  }
  function union(a: string, b: string) {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  }

  for (const id of vulnIds) {
    for (const alias of details.get(id)?.aliases ?? []) {
      if (idSet.has(alias)) union(id, alias);
    }
  }

  const groups = new Map<string, string[]>();
  for (const id of vulnIds) {
    const root = find(id);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root)!.push(id);
  }

  const pickBest = (candidates: string[]) => candidates.find((id) => id.startsWith("GHSA-")) ?? candidates[0]!;
  return [...groups.values()].map((group) => {
    const withSeverity = group.filter((id) => (details.get(id)?.severity ?? "UNKNOWN") !== "UNKNOWN");
    return pickBest(withSeverity.length > 0 ? withSeverity : group);
  });
}

// Outcome of a dependency-CVE lookup. `failed` means OSV could not be queried (HTTP error, timeout, network
// failure), which is NOT the same as "queried and found nothing" - callers that score the result must not treat
// a failed lookup as a clean one.
export interface DependencyCheckOutcome {
  status: "ok" | "failed";
  results: DependencyVulnerabilityResult[];
  reason?: string;
}

// Batches every declared dependency to OSV.dev's free public API (no key
// required). Network failure or a malformed manifest degrades to an empty
// result rather than failing the analysis - dependency CVE data is a
// nice-to-have security signal, not a hard requirement for scoring to proceed.
// Repo Analysis keeps this empty-on-failure behaviour; the Workspace uses
// checkDependenciesWithStatus so it can tell a failed lookup from a clean one.
export async function checkDependencies(manifest: ManifestMatch): Promise<DependencyVulnerabilityResult[]> {
  return (await checkDependenciesWithStatus(manifest)).results;
}

export async function checkDependenciesWithStatus(manifest: ManifestMatch): Promise<DependencyCheckOutcome> {
  const entries = manifest.entries.slice(0, MAX_MANIFEST_ENTRIES);
  if (entries.length === 0) return { status: "ok", results: [] };

  const queries = entries.map(({ name, version }) => ({
    package: { name, ecosystem: manifest.ecosystem },
    version,
  }));

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(OSV_BATCH_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ queries }),
      signal: controller.signal,
    });
    if (!response.ok) return { status: "failed", results: [], reason: `OSV.dev responded with HTTP ${response.status}` };

    const body = (await response.json()) as { results?: { vulns?: { id: string }[] }[] };
    const results = body.results ?? [];

    const allIds = results.flatMap((r) => r.vulns?.map((v) => v.id) ?? []);
    const details = await fetchVulnDetails(allIds);

    const found = entries
      .map(({ name, version }, i) => {
        const vulnIds = results[i]?.vulns?.map((v) => v.id) ?? [];
        const dedupedIds = dedupeAliasedVulns(vulnIds, details);
        return {
          package: name,
          version,
          ecosystem: manifest.ecosystem,
          vulnerabilities: dedupedIds.map((id) => {
            const detail = details.get(id);
            return { id, summary: detail?.summary ?? "", severity: detail?.severity ?? "UNKNOWN" };
          }),
        };
      })
      .filter((r) => r.vulnerabilities.length > 0);
    return { status: "ok", results: found };
  } catch (err) {
    return { status: "failed", results: [], reason: err instanceof Error && err.name === "AbortError" ? "OSV.dev request timed out" : "OSV.dev could not be reached" };
  } finally {
    clearTimeout(timeout);
  }
}
