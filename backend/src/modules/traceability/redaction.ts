import { createHmac } from "node:crypto";
import { contentHash } from "@shared/canonical-json";
import { CREDENTIAL_PATTERNS, HIGH_ENTROPY_MIN_LENGTH, HIGH_ENTROPY_THRESHOLD, shannonEntropy, type SecretFinding } from "@infra/signals/security-signals";
import type { OwaspFinding } from "@infra/security/owasp-patterns";
import type { ApiHazardFinding } from "@infra/security/api-hazards";
import type { DependencyVulnerabilityResult } from "@infra/security/osv-client";
import { MAX_EVIDENCE_ITEMS, type EvidenceItem, type EvidenceKind } from "./trace.types";

// Evidence redaction (traceability spec 13.3). A trace must never become a second place a credential is kept:
//  - secrets are stored as a kind, a location and a keyed hash. No preview characters, and the hash is an HMAC under a
//    server key, so it cannot be used to confirm a guess without that key;
//  - other findings keep at most 200 characters of the offending line, and only after it passes the same secret scan the
//    detector uses. If it does not, the excerpt is replaced by a marker.

export const REDACTED_MARKER = "[redacted: possible secret]";
const SNIPPET_LIMIT = 200;

// The key the keyed hashes use. A dedicated key is preferred; the session secret is the fallback so a deployment that
// already has one needs no new configuration.
export function evidenceKey(): string {
  const key = process.env.TRACE_EVIDENCE_KEY || process.env.JWT_SECRET;
  if (!key) throw new Error("TRACE_EVIDENCE_KEY or JWT_SECRET must be set to build an evidence trace");
  return key;
}

export function containsSecret(text: string): boolean {
  if (CREDENTIAL_PATTERNS.some(({ pattern }) => pattern.test(text))) return true;
  // A long, high-entropy token is treated as a secret even when it matches no named format.
  return text.split(/[^A-Za-z0-9+/_=-]+/).some((token) => token.length >= HIGH_ENTROPY_MIN_LENGTH && shannonEntropy(token) >= HIGH_ENTROPY_THRESHOLD);
}

export function redactText(text: string): string {
  const excerpt = text.slice(0, SNIPPET_LIMIT);
  return containsSecret(excerpt) ? REDACTED_MARKER : excerpt;
}

function keyedHash(key: string, kind: string, snippet: string): string {
  return `hmac-sha256:${createHmac("sha256", key).update(`${kind}\u0000${snippet}`).digest("hex")}`;
}

export interface EvidenceSources {
  eslint: { line: number; column: number; ruleId: string | null; severity: string; message: string }[];
  owasp: OwaspFinding[];
  secrets: SecretFinding[];
  apiHazards: ApiHazardFinding[];
  dependencyVulnerabilities: DependencyVulnerabilityResult[];
}

interface Candidate {
  kind: EvidenceKind;
  rank: number;
  payload: Record<string, unknown>;
}

// Lower rank is kept first when the list is capped: secrets, then the most severe findings.
const SEVERITY_RANK: Record<string, number> = { critical: 1, error: 1, high: 2, medium: 3, warning: 3, low: 4 };
const rankOf = (severity: string): number => SEVERITY_RANK[severity.toLowerCase()] ?? 5;

function candidates(src: EvidenceSources, key: string): Candidate[] {
  const out: Candidate[] = [];
  for (const s of src.secrets) {
    out.push({ kind: "secret", rank: 0, payload: { kind: s.kind, file: s.file, line: s.line, keyedHash: keyedHash(key, s.kind, s.snippet) } });
  }
  for (const f of src.owasp) {
    out.push({ kind: "owasp", rank: 2, payload: { owaspCategory: f.owaspCategory, cweId: f.cweId, line: f.line, snippet: redactText(f.snippet) } });
  }
  for (const h of src.apiHazards) {
    out.push({ kind: "apiHazard", rank: rankOf(h.severity), payload: { ruleId: h.ruleId, severity: h.severity, cweId: h.cweId, line: h.line, column: h.column, title: h.title, snippet: redactText(h.snippet) } });
  }
  for (const dep of src.dependencyVulnerabilities) {
    const worst = Math.min(5, ...dep.vulnerabilities.map((v) => rankOf(v.severity === "MODERATE" ? "medium" : v.severity)));
    out.push({
      kind: "dependencyVuln",
      rank: worst,
      // Advisory summaries are third-party text and are not stored; the id is enough to look one up.
      payload: { package: dep.package, version: dep.version, ecosystem: dep.ecosystem, vulnerabilities: dep.vulnerabilities.map((v) => ({ id: v.id, severity: v.severity })) },
    });
  }
  for (const m of src.eslint) {
    out.push({ kind: "eslint", rank: rankOf(m.severity), payload: { ruleId: m.ruleId, severity: m.severity, line: m.line, column: m.column, message: redactText(m.message) } });
  }
  return out;
}

export interface EvidenceResult {
  items: EvidenceItem[];
  total: number;
  kept: number;
  overflow: boolean;
}

// Builds the redacted, capped evidence list. Beyond the cap it keeps the most severe items and adds one summary item
// with the counts and a hash of the full list, so the existence of what was dropped stays verifiable.
export function buildEvidence(src: EvidenceSources, key: string): EvidenceResult {
  const all = candidates(src, key);
  const ordered = all.map((c, index) => ({ c, index })).sort((a, b) => a.c.rank - b.c.rank || a.index - b.index);
  const overflow = all.length > MAX_EVIDENCE_ITEMS;
  const kept = ordered.slice(0, MAX_EVIDENCE_ITEMS);
  const counters = new Map<EvidenceKind, number>();
  const items: EvidenceItem[] = kept.map(({ c }) => {
    const n = counters.get(c.kind) ?? 0;
    counters.set(c.kind, n + 1);
    return { evidenceId: `${c.kind}:${n}`, kind: c.kind, redactedPayload: c.payload, payloadHash: contentHash(c.payload), overflow };
  });

  if (overflow) {
    const byKind: Record<string, number> = {};
    for (const c of all) byKind[c.kind] = (byKind[c.kind] ?? 0) + 1;
    const payload = { total: all.length, kept: kept.length, byKind, fullListHash: contentHash(all.map((c) => c.payload)) };
    items.push({ evidenceId: "overflow:0", kind: "overflow", redactedPayload: payload, payloadHash: contentHash(payload), overflow: true });
  }
  return { items, total: all.length, kept: kept.length, overflow };
}

// The evidence kind a scored signal draws on, so a normalisation event can point at the evidence behind it.
export function evidenceKindForSignal(metricName: string): EvidenceKind | null {
  if (metricName.startsWith("eslint")) return "eslint";
  if (metricName === "owaspFindingsCount") return "owasp";
  if (metricName === "secretsFound") return "secret";
  if (metricName === "apiHazardPenalty") return "apiHazard";
  if (metricName.startsWith("dependencyVuln")) return "dependencyVuln";
  return null;
}
