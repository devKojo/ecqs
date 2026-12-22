import { sha256Hex } from "@shared/canonical-json";
import type { SourceSnapshotRecord } from "./trace.types";

// Text canonicalisation (traceability spec 6.3): UTF-8, byte-order mark stripped, CRLF and lone CR normalised to LF. Two
// copies of the same code that differ only in line endings or a BOM then share a canonical hash, while the raw hash still
// distinguishes exactly what was received.
export function canonicaliseText(text: string): string {
  const withoutBom = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  return withoutBom.replace(/\r\n?/g, "\n");
}

export interface SnapshotInput {
  code: string;
  language: string;
  filename?: string;
  /** How many syntax-error findings the server's parse produced; a high count suggests the asserted language is wrong. */
  syntaxErrorFindings: number;
  origin?: string | null;
}

// Hashes and measurements of one source. The source text itself is not stored here: the history run already holds it,
// and keeping a second copy would only widen what is retained.
export function snapshotSource(input: SnapshotInput): SourceSnapshotRecord {
  const raw = Buffer.from(input.code, "utf8");
  return {
    rawHash: `sha256:${sha256Hex(input.code)}`,
    canonicalHash: `sha256:${sha256Hex(canonicaliseText(input.code))}`,
    manifest: [{ path: input.filename ?? "snippet", bytes: raw.length, lines: input.code.split("\n").length }],
    language: input.language,
    languageProvenance: { asserted: input.language, source: "client_asserted", syntaxErrorFindings: input.syntaxErrorFindings },
    // The 200,000-character limit is enforced against UTF-16 code units, so record that and the code point count.
    lengthUtf16: input.code.length,
    lengthCodePoints: Array.from(input.code).length,
    origin: input.origin ?? null,
  };
}
