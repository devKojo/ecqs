import type Parser from "tree-sitter";
import type { SampledFile } from "./sample-parser";
import { parseFiles } from "@infra/parsing/ast-utils";

export interface SecretFinding {
  file: string;
  line: number;
  kind: string;
  snippet: string;
}

// Named-credential regexes (spec §9.4). These match known formats directly,
// independent of entropy.
export const CREDENTIAL_PATTERNS: { kind: string; pattern: RegExp }[] = [
  { kind: "AWS Access Key", pattern: /AKIA[0-9A-Z]{16}/ },
  { kind: "JWT", pattern: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { kind: "PEM Private Key", pattern: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
];

export function shannonEntropy(value: string): number {
  if (value.length === 0) return 0;
  const counts = new Map<string, number>();
  for (const ch of value) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / value.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

// High-entropy string literals (>=20 chars, entropy >= 4.0 bits/char) are
// flagged as likely secrets even when they don't match a named format.
export const HIGH_ENTROPY_THRESHOLD = 4.0;
export const HIGH_ENTROPY_MIN_LENGTH = 20;

const CREDENTIAL_NAME_PATTERN = /^(api[_-]?key|secret|token|password)$/i;

// A string literal assigned to (or keyed by) a credential-shaped name, e.g.
// `apiKey = "..."`, `{ password: "..." }`, `password="..."` — approximates
// the old "Generic API Key Assignment" line regex using the AST's assignment/
// property-key fields instead of matching name+value on one source line.
export function hasCredentialLikeName(stringNode: Parser.SyntaxNode): boolean {
  const parent = stringNode.parent;
  if (!parent) return false;
  const candidates = [parent.childForFieldName("name"), parent.childForFieldName("left"), parent.childForFieldName("key")];
  return candidates.some((c) => c && CREDENTIAL_NAME_PATTERN.test(c.text.replace(/["'`]/g, "")));
}

// A finding must point at the secret, not repeat it: the report is returned to the browser, stored with the run and
// exported, so the value itself would leak wherever the report goes. Keep the quote, a short hint and the length.
export function maskSecretSnippet(text: string): string {
  const trimmed = text.trim();
  const quote = /^["'`]/.test(trimmed) ? trimmed[0] : "";
  const inner = quote ? trimmed.slice(1, trimmed.endsWith(quote) && trimmed.length > 1 ? -1 : undefined) : trimmed;
  const flat = inner.replace(/\s+/g, " ");
  const hint = flat.length > 12 ? `${flat.slice(0, 4)}�${flat.slice(-2)}` : "";
  return `${quote}${hint}[redacted, ${inner.length} chars]${quote}`;
}

// Same regex/entropy detection as before, but scoped to AST string-literal
// nodes (LanguageProfile.stringNodeTypes) instead of scanning raw source
// lines — cuts false positives from matches inside comments or non-string
// tokens, and works uniformly across JS/TS/Python/Java/Go string syntaxes.
export function detectSecrets(files: SampledFile[]): SecretFinding[] {
  const astFiles = parseFiles(files);
  const findings: SecretFinding[] = [];

  for (const file of astFiles) {
    for (const stringNode of file.root.descendantsOfType(file.profile.stringNodeTypes)) {
      const text = stringNode.text;
      const line = stringNode.startPosition.row + 1;
      const snippet = maskSecretSnippet(text);

      for (const { kind, pattern } of CREDENTIAL_PATTERNS) {
        if (pattern.test(text)) {
          findings.push({ file: file.path, line, kind, snippet });
        }
      }

      if (hasCredentialLikeName(stringNode)) {
        findings.push({ file: file.path, line, kind: "Generic API Key Assignment", snippet });
      }

      const inner = text.slice(1, -1); // strip the surrounding quote characters
      if (inner.length >= HIGH_ENTROPY_MIN_LENGTH && shannonEntropy(inner) >= HIGH_ENTROPY_THRESHOLD) {
        findings.push({ file: file.path, line, kind: "High-Entropy String", snippet });
      }
    }
  }

  return findings;
}
