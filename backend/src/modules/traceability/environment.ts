import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { contentHash } from "@shared/canonical-json";
import { CORE_RULES } from "@infra/static-analysis/eslint-analyzer";
import { API_HAZARD_RULES } from "@infra/security/api-hazard-rules";
import { OWASP_PATTERN_SET_VERSION } from "@infra/security/owasp-patterns";

// Tool and environment capture (traceability spec 9.3). A score depends on the tools that produced the evidence, so a
// trace records which versions ran. Reproducibility claims then state their conditions: same source, same configuration,
// same method set, same environment.

export interface TraceEnvironment {
  node: string;
  eslint: string;
  typescriptEslintParser: string;
  treeSitter: string;
  grammars: Record<string, string>;
  eslintRulesHash: string;
  apiHazardRuleSet: { count: number; hash: string };
  owaspPatternSetVersion: string;
}

const GRAMMAR_PACKAGES: Record<string, string> = {
  javascript: "tree-sitter-javascript",
  typescript: "tree-sitter-typescript",
  python: "tree-sitter-python",
  java: "tree-sitter-java",
  go: "tree-sitter-go",
  c: "tree-sitter-c",
  cpp: "tree-sitter-cpp",
  csharp: "tree-sitter-c-sharp",
  php: "tree-sitter-php",
};

// Reads a dependency's version from its own package.json. Some packages do not export their package.json, so resolve the
// entry point and walk up to the directory that holds a package.json carrying the expected name.
export function readPackageVersion(name: string): string {
  try {
    let dir = path.dirname(require.resolve(name));
    for (let i = 0; i < 8; i++) {
      const candidate = path.join(dir, "package.json");
      if (existsSync(candidate)) {
        const pkg = JSON.parse(readFileSync(candidate, "utf8")) as { name?: string; version?: string };
        if (pkg.name === name && pkg.version) return pkg.version;
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } catch {
    // fall through: an unreadable version is recorded as unknown rather than failing the analysis
  }
  return "unknown";
}

let cached: { environment: TraceEnvironment; hash: string } | null = null;

export function captureEnvironment(): { environment: TraceEnvironment; hash: string } {
  if (cached) return cached;
  const environment: TraceEnvironment = {
    node: process.versions.node,
    eslint: readPackageVersion("eslint"),
    typescriptEslintParser: readPackageVersion("@typescript-eslint/parser"),
    treeSitter: readPackageVersion("tree-sitter"),
    grammars: Object.fromEntries(Object.entries(GRAMMAR_PACKAGES).map(([language, pkg]) => [language, readPackageVersion(pkg)])),
    eslintRulesHash: contentHash(CORE_RULES),
    apiHazardRuleSet: { count: API_HAZARD_RULES.length, hash: contentHash(API_HAZARD_RULES.map((r) => r.id).sort()) },
    owaspPatternSetVersion: OWASP_PATTERN_SET_VERSION,
  };
  cached = { environment, hash: contentHash(environment) };
  return cached;
}

// Flattens the environment into the string map a trace event carries as its parameters.
export function environmentParameters(environment: TraceEnvironment): Record<string, string> {
  const out: Record<string, string> = {
    node: environment.node,
    eslint: environment.eslint,
    typescriptEslintParser: environment.typescriptEslintParser,
    treeSitter: environment.treeSitter,
    eslintRulesHash: environment.eslintRulesHash,
    apiHazardRuleCount: String(environment.apiHazardRuleSet.count),
    apiHazardRulesHash: environment.apiHazardRuleSet.hash,
    owaspPatternSetVersion: environment.owaspPatternSetVersion,
  };
  for (const [language, version] of Object.entries(environment.grammars)) out[`grammar.${language}`] = version;
  return out;
}
