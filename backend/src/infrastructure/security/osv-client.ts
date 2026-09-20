const OSV_BATCH_URL = "https://api.osv.dev/v1/querybatch";
const OSV_VULN_URL = "https://api.osv.dev/v1/vulns/";
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_DETAIL_LOOKUPS = 200; // cap on unique vuln IDs to fetch full details for, per analysis

export interface DependencyVulnerability {
  id: string;
  summary: string;
  severity: string;
}

export interface DependencyVulnerabilityResult {
  package: string;
  version: string;
  vulnerabilities: DependencyVulnerability[];
}

interface PackageJsonShape {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

function stripVersionRange(version: string): string {
  return version.replace(/^[\^~>=<]+/, "").trim();
}

function extractSeverity(vuln: { database_specific?: { severity?: string }; severity?: { type: string; score: string }[] }): string {
  if (vuln.database_specific?.severity) return vuln.database_specific.severity;
  if (vuln.severity && vuln.severity.length > 0) return vuln.severity[0]!.score;
  return "UNKNOWN";
}

interface OsvVulnDetail {
  id: string;
  summary?: string;
  database_specific?: { severity?: string };
  severity?: { type: string; score: string }[];
}

// The batch endpoint only returns {id, modified} per vuln - no severity or
// summary. Those live on the full vuln record, so fetch each unique ID
// individually to fill them in. A failed lookup degrades to UNKNOWN/empty
// for that one vuln rather than failing the whole dependency check.
async function fetchVulnDetails(ids: string[]): Promise<Map<string, { summary: string; severity: string }>> {
  const details = new Map<string, { summary: string; severity: string }>();
  const uniqueIds = [...new Set(ids)].slice(0, MAX_DETAIL_LOOKUPS);

  await Promise.all(
    uniqueIds.map(async (id) => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
      try {
        const response = await fetch(`${OSV_VULN_URL}${id}`, { signal: controller.signal });
        if (!response.ok) return;
        const vuln = (await response.json()) as OsvVulnDetail;
        details.set(id, { summary: vuln.summary ?? "", severity: extractSeverity(vuln) });
      } catch {
        // leave this id out of the map - callers fall back to UNKNOWN/empty
      } finally {
        clearTimeout(timeout);
      }
    }),
  );

  return details;
}

// Batches every declared dependency to OSV.dev's free public API (no key
// required). Network failure or a malformed manifest degrades to an empty
// result rather than failing the analysis — dependency CVE data is a
// nice-to-have security signal, not a hard requirement for scoring to proceed.
export async function checkDependencies(packageJsonContent: string): Promise<DependencyVulnerabilityResult[]> {
  let manifest: PackageJsonShape;
  try {
    manifest = JSON.parse(packageJsonContent);
  } catch {
    return [];
  }

  const deps = { ...manifest.dependencies, ...manifest.devDependencies };
  const entries = Object.entries(deps).slice(0, 100); // batch size cap, mirrors other sandboxed extraction caps in this codebase
  if (entries.length === 0) return [];

  const queries = entries.map(([name, version]) => ({
    package: { name, ecosystem: "npm" },
    version: stripVersionRange(version),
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
    if (!response.ok) return [];

    const body = (await response.json()) as { results?: { vulns?: { id: string }[] }[] };
    const results = body.results ?? [];

    const allIds = results.flatMap((r) => r.vulns?.map((v) => v.id) ?? []);
    const details = await fetchVulnDetails(allIds);

    return entries
      .map(([name, version], i) => {
        const vulns = results[i]?.vulns ?? [];
        return {
          package: name,
          version: stripVersionRange(version),
          vulnerabilities: vulns.map((v) => {
            const detail = details.get(v.id);
            return { id: v.id, summary: detail?.summary ?? "", severity: detail?.severity ?? "UNKNOWN" };
          }),
        };
      })
      .filter((r) => r.vulnerabilities.length > 0);
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}
