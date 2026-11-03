import { createHash } from "node:crypto";

// Deterministic JSON for hashing: object keys sorted, no whitespace, arrays in order. Covers the values the trace and
// the method registry hold (strings, finite numbers, booleans, null, arrays, plain objects). RFC 8785 (JCS) is the
// target in the traceability spec; for this value set the two agree, and a full JCS implementation can replace this
// without changing callers.
export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "string":
      return JSON.stringify(value);
    case "boolean":
      return value ? "true" : "false";
    case "number":
      if (!Number.isFinite(value)) throw new Error("canonicalJson: non-finite numbers cannot be represented");
      return JSON.stringify(value);
    case "object": {
      if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
      const entries = Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
    }
    default:
      throw new Error(`canonicalJson: unsupported value of type ${typeof value}`);
  }
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

// "sha256:<hex>" of the canonical JSON of a value: the identifier used for method versions and (later) trace events.
export function contentHash(value: unknown): string {
  return `sha256:${sha256Hex(canonicalJson(value))}`;
}
