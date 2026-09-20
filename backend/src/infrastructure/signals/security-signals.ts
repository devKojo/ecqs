import type { SampledFile } from "./sample-parser";

export interface SecretFinding {
  file: string;
  line: number;
  kind: string;
  snippet: string;
}

// Named-credential regexes (spec §9.4). These match known formats directly,
// independent of entropy.
const CREDENTIAL_PATTERNS: { kind: string; pattern: RegExp }[] = [
  { kind: "AWS Access Key", pattern: /AKIA[0-9A-Z]{16}/ },
  { kind: "JWT", pattern: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { kind: "PEM Private Key", pattern: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { kind: "Generic API Key Assignment", pattern: /(api[_-]?key|secret|token|password)\s*[:=]\s*["'][A-Za-z0-9+/_-]{16,}["']/i },
];

function shannonEntropy(value: string): number {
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

// High-entropy quoted string literals (>=20 chars, entropy >= 4.0 bits/char)
// are flagged as likely secrets even when they don't match a named format.
const QUOTED_STRING = /["']([A-Za-z0-9+/=_-]{20,})["']/g;
const HIGH_ENTROPY_THRESHOLD = 4.0;

export function detectSecrets(files: SampledFile[]): SecretFinding[] {
  const findings: SecretFinding[] = [];

  for (const file of files) {
    const lines = file.content.split("\n");
    lines.forEach((line, idx) => {
      for (const { kind, pattern } of CREDENTIAL_PATTERNS) {
        if (pattern.test(line)) {
          findings.push({ file: file.path, line: idx + 1, kind, snippet: line.trim().slice(0, 120) });
        }
      }

      let match: RegExpExecArray | null;
      QUOTED_STRING.lastIndex = 0;
      while ((match = QUOTED_STRING.exec(line))) {
        const candidate = match[1]!;
        if (shannonEntropy(candidate) >= HIGH_ENTROPY_THRESHOLD) {
          findings.push({ file: file.path, line: idx + 1, kind: "High-Entropy String", snippet: line.trim().slice(0, 120) });
        }
      }
    });
  }

  return findings;
}
