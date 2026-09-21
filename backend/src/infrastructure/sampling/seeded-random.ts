import crypto from "node:crypto";

// Same commit + same sampling version must always produce the same seed
// (and therefore the same sample) - the spec's reproducibility requirement.
export function deriveSeed(commitSha: string, samplingVersion: string): number {
  const hash = crypto.createHash("sha256").update(`${commitSha}:${samplingVersion}`).digest();
  return hash.readUInt32BE(0);
}

// mulberry32 - small, fast, statistically sufficient for tie-breaking and
// sampling (not cryptographic use). Single 32-bit state word.
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Fisher-Yates using the given deterministic RNG - never Math.random.
export function seededShuffle<T>(items: T[], rng: () => number): T[] {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}
