import type { CanonicalLanguage } from "@infra/parsing/grammars";
import { isParseableLanguage } from "@infra/parsing/parser";
import { API_HAZARD_RULES } from "./api-hazard-rules";

// Which security detectors actually have rules for a language (traceability spec 10.1). A detector with no rules for a
// language did not "find nothing": it could not look. Scoring that as a clean result inflates Security, so the Workspace
// leaves an UNSUPPORTED detector's signal out of the Security mean and reports it instead.
export type DetectorId = "owaspPatterns" | "apiHazards" | "secrets";

// SUPPORTED: rules across several vulnerability classes. PARTIAL: a deliberately narrow starting set, so a clean result
// is weaker evidence. UNSUPPORTED: no rules for this language.
export type DetectorCoverage = "SUPPORTED" | "PARTIAL" | "UNSUPPORTED";

// OWASP-style pattern coverage per language, from owasp-patterns.ts. JavaScript and TypeScript have SQL injection, XSS,
// path traversal and SSRF checks; Python, Java and Go add one or two checks of their own on top of SQL concatenation;
// C, C++ and C# only have the SQL string-concatenation check; PHP has none. detector-coverage.test.ts checks this table
// against the detector's real behaviour so it cannot drift from the rules.
const OWASP_COVERAGE: Record<CanonicalLanguage, DetectorCoverage> = {
  javascript: "SUPPORTED",
  typescript: "SUPPORTED",
  jsx: "SUPPORTED",
  tsx: "SUPPORTED",
  python: "PARTIAL",
  java: "PARTIAL",
  go: "PARTIAL",
  c: "PARTIAL",
  cpp: "PARTIAL",
  csharp: "PARTIAL",
  php: "UNSUPPORTED",
};

const NONE: Record<DetectorId, DetectorCoverage> = { owaspPatterns: "UNSUPPORTED", apiHazards: "UNSUPPORTED", secrets: "UNSUPPORTED" };

// All three detectors work on the syntax tree, so a language the parser does not handle (for example a dependency
// manifest analysed as json) has no coverage at all.
export function securityDetectorCoverage(language: string): Record<DetectorId, DetectorCoverage> {
  const lang = language.toLowerCase();
  if (!isParseableLanguage(lang)) return { ...NONE };
  const hasHazardRules = API_HAZARD_RULES.some((rule) => rule.languages.includes(lang));
  return {
    owaspPatterns: OWASP_COVERAGE[lang],
    apiHazards: hasHazardRules ? "SUPPORTED" : "UNSUPPORTED",
    secrets: "SUPPORTED",
  };
}
