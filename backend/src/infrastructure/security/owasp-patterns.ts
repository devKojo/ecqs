import type { SampledFile } from "@infra/signals/sample-parser";

export interface OwaspFinding {
  owaspCategory: string;
  cweId: string;
  file: string;
  line: number;
  snippet: string;
  remediationHint: string;
}

interface PatternDef {
  owaspCategory: string;
  cweId: string;
  pattern: RegExp;
  remediationHint: string;
}

// Pattern-matching approximations of OWASP Top 10 (2021) categories — see
// the plan's explicit scope note: this is NOT cross-file taint/data-flow
// analysis (which would trace untrusted input from source to sink across the
// whole call graph). It flags syntactic patterns known to commonly indicate
// each vulnerability class, the same way the spec's own worked examples do.
const PATTERNS: PatternDef[] = [
  {
    owaspCategory: "A03:2021 - Injection (SQL)",
    cweId: "CWE-89",
    pattern: /\.(query|execute)\s*\(\s*[`'"][^`'"]*\$\{|\.(query|execute)\s*\(\s*["'][^"']*["']\s*\+/,
    remediationHint: "Use parameterised queries / prepared statements instead of building SQL via string concatenation or interpolation.",
  },
  {
    owaspCategory: "A03:2021 - Injection (XSS)",
    cweId: "CWE-79",
    pattern: /\.innerHTML\s*=(?!=)|dangerouslySetInnerHTML/,
    remediationHint: "Avoid injecting unsanitised content into the DOM; use textContent or a sanitiser (e.g. DOMPurify) before rendering HTML.",
  },
  {
    owaspCategory: "A01:2021 - Broken Access Control (Path Traversal)",
    cweId: "CWE-22",
    pattern: /fs\.(readFile|writeFile|unlink|readFileSync|writeFileSync)\s*\([^)]*(req\.(params|query|body)|userInput)/,
    remediationHint: "Validate and normalise file paths derived from user input before passing them to filesystem calls; reject paths containing '..'.",
  },
  {
    owaspCategory: "A08:2021 - Software and Data Integrity Failures (Insecure Deserialization)",
    cweId: "CWE-502",
    pattern: /eval\s*\(\s*JSON\.|yaml\.load\s*\((?!.*safeLoad)/,
    remediationHint: "Use JSON.parse instead of eval for JSON, and a safe-mode YAML loader (e.g. yaml.safeLoad / js-yaml with SAFE_SCHEMA).",
  },
  {
    owaspCategory: "A10:2021 - Server-Side Request Forgery (SSRF)",
    cweId: "CWE-918",
    pattern: /(fetch|axios(\.get|\.post)?|http\.request)\s*\(\s*(?!["'`])\w+/,
    remediationHint: "Validate and allowlist any URL built from user input before making an outbound request (see the SSRF guard in infrastructure/net/safe-fetch.ts for the pattern already used elsewhere in this codebase).",
  },
  {
    owaspCategory: "A07:2021 - Identification and Authentication Failures",
    cweId: "CWE-798",
    pattern: /(password|token|secret)\s*===?\s*["'][^"']+["']/i,
    remediationHint: "Never compare credentials against a hardcoded literal; use a constant-time comparison against a securely stored, hashed value.",
  },
];

export function scanOwaspPatterns(files: SampledFile[]): OwaspFinding[] {
  const findings: OwaspFinding[] = [];

  for (const file of files) {
    const lines = file.content.split("\n");
    lines.forEach((line, idx) => {
      for (const def of PATTERNS) {
        if (def.pattern.test(line)) {
          findings.push({
            owaspCategory: def.owaspCategory,
            cweId: def.cweId,
            file: file.path,
            line: idx + 1,
            snippet: line.trim().slice(0, 160),
            remediationHint: def.remediationHint,
          });
        }
      }
    });
  }

  return findings;
}
