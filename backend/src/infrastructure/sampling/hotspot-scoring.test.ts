import { describe, it, expect } from "vitest";
import { scoreHotspots, selectHotspotFiles } from "./hotspot-scoring";
import type { SampledFile } from "@infra/signals/sample-parser";

function complexFile(path: string): SampledFile {
  return {
    path,
    content: `
function a(x) { if (x) { if (x > 1) { if (x > 2) { if (x > 3) { return 1; } } } } return 0; }
function b(x) { if (x) { return 1; } return 0; }
`,
  };
}

function simpleFile(path: string): SampledFile {
  return { path, content: `function noop() { return 1; }` };
}

describe("scoreHotspots", () => {
  it("scores a more complex file higher than a trivial one", () => {
    const files = [complexFile("src/complex.ts"), simpleFile("src/simple.ts")];
    const scores = scoreHotspots(files, [], []);

    const complex = scores.find((s) => s.path === "src/complex.ts")!;
    const simple = scores.find((s) => s.path === "src/simple.ts")!;
    expect(complex.score).toBeGreaterThan(simple.score);
  });

  it("boosts a file's score when it has a secret finding", () => {
    const files = [simpleFile("src/a.ts"), simpleFile("src/b.ts")];
    const scores = scoreHotspots(files, [{ file: "src/a.ts", line: 1, kind: "aws_key", snippet: "..." }], []);

    const a = scores.find((s) => s.path === "src/a.ts")!;
    const b = scores.find((s) => s.path === "src/b.ts")!;
    expect(a.score).toBeGreaterThan(b.score);
  });

  it("boosts a file's score when it has a deprecated/insecure API finding", () => {
    const files = [simpleFile("src/a.ts"), simpleFile("src/b.ts")];
    const hazard = {
      ruleId: "js-fs-exists",
      category: "deprecated" as const,
      severity: "low" as const,
      cweId: "CWE-367",
      file: "src/a.ts",
      line: 1,
      column: 1,
      snippet: "fs.exists(p)",
      title: "Deprecated fs.exists",
      message: "m",
      remediation: "r",
      confidence: "high" as const,
    };
    const scores = scoreHotspots(files, [], [], [hazard]);

    expect(scores.find((s) => s.path === "src/a.ts")!.score).toBeGreaterThan(scores.find((s) => s.path === "src/b.ts")!.score);
  });

  it("returns scores sorted highest first", () => {
    const files = [simpleFile("a.ts"), complexFile("b.ts")];
    const scores = scoreHotspots(files, [], []);
    expect(scores[0]!.score).toBeGreaterThanOrEqual(scores[1]!.score);
  });
});

describe("selectHotspotFiles", () => {
  it("selects between 10 and 15 files for a 40-file sample", () => {
    const files = Array.from({ length: 40 }, (_, i) => simpleFile(`file${i}.ts`));
    const scores = scoreHotspots(files, [], []);
    const selected = selectHotspotFiles(files, scores);
    expect(selected.length).toBeGreaterThanOrEqual(10);
    expect(selected.length).toBeLessThanOrEqual(15);
  });

  it("never selects more files than are available", () => {
    const files = [simpleFile("a.ts"), simpleFile("b.ts")];
    const scores = scoreHotspots(files, [], []);
    const selected = selectHotspotFiles(files, scores);
    expect(selected.length).toBe(2);
  });
});
