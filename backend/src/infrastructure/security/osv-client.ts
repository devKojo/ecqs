const OSV_BATCH_URL = "https://api.osv.dev/v1/querybatch";
const REQUEST_TIMEOUT_MS = 8_000;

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

    const body = (await response.json()) as { results?: { vulns?: { id: string; summary?: string; database_specific?: { severity?: string }; severity?: { type: string; score: string }[] }[] }[] };
    const results = body.results ?? [];

    return entries
      .map(([name, version], i) => {
        const vulns = results[i]?.vulns ?? [];
        return {
          package: name,
          version: stripVersionRange(version),
          vulnerabilities: vulns.map((v) => ({ id: v.id, summary: v.summary ?? "", severity: extractSeverity(v) })),
        };
      })
      .filter((r) => r.vulnerabilities.length > 0);
  } catch {
    return [];
  } finally {
    clearTimeout(timeout);
  }
}
