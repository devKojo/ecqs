import { describe, expect, it } from "vitest";
import type { SampledFile } from "./sample-parser";
import { computeCyclomaticComplexity } from "./complexity-signals";
import { computeAverageFunctionLength, estimateDuplication } from "./maintainability-signals";
import { computeDocumentationCoverage } from "./documentation-signals";
import { detectSecrets } from "./security-signals";
import { collectTraceEvidence } from "./trace-evidence";

// The evidence is a second reading of the same syntax trees the extractors use. These tests pin that every aggregate
// the score uses can be recomputed from the evidence, so the Trace can never show a case the score did not see.

const PY = `
def build_index(items, flag):
    """Docstring."""
    out = []
    for item in items:
        if item and flag:
            out.append(item)
        elif item or flag:
            out.append(None)
    return out

def render(x):
    return x if x else None

class Report:
    def run(self):
        token = "Xk9#mQ7$pL2!vN8@rT4^wZ1&"
        password = "letmein12345"
        quiet = "hello world"
        return token
`;

const JS = `
/** documented */
function a(x) { if (x && x > 1) { return 1; } return 2; }
function b(x) { if (x && x > 1) { return 1; } return 2; }
function c(list) { for (const i of list) { while (i) { break; } } return list.length > 0 ? 1 : 0; }
const apiKey = "AKIAABCDEFGHIJKLMNOP";
const blob = "Xk9#mQ7$pL2!vN8@rT4^wZ1&aB3cD5eF";
`;

const CASES: { name: string; files: SampledFile[] }[] = [
  { name: "python", files: [{ path: "snippet.py", content: PY }] },
  { name: "javascript", files: [{ path: "snippet.js", content: JS }] },
  { name: "two files", files: [{ path: "a.js", content: JS }, { path: "b.py", content: PY }] },
  { name: "empty", files: [{ path: "snippet.js", content: "" }] },
];

describe("collectTraceEvidence parity with the signal extractors", () => {
  for (const { name, files } of CASES) {
    describe(name, () => {
      const evidence = collectTraceEvidence(files);

      it("recomputes the complexity aggregate from per-function evidence", () => {
        const real = computeCyclomaticComplexity(files);
        const ccs = evidence.functions.map((f) => f.cc);
        const mean = ccs.length ? ccs.reduce((s, v) => s + v, 0) / ccs.length : 0;
        expect(mean).toBe(real.avgCyclomaticComplexity);
        expect(ccs.length ? Math.max(...ccs) : 0).toBe(real.maxCyclomaticComplexity);
        expect(ccs.filter((c) => c > 15).length).toBe(real.functionsOverThreshold);
        for (const f of evidence.functions) expect(f.cc).toBe(1 + f.branches + f.shortCircuits);
      });

      it("recomputes the function-length aggregate", () => {
        const lengths = evidence.functions.map((f) => f.length);
        const mean = lengths.length ? lengths.reduce((s, v) => s + v, 0) / lengths.length : 0;
        expect(mean).toBe(computeAverageFunctionLength(files));
      });

      it("recomputes the documentation coverage", () => {
        const real = computeDocumentationCoverage(files);
        expect(evidence.declarations.length).toBe(real.totalDeclarations);
        expect(evidence.declarations.filter((d) => d.documented).length).toBe(real.documentedDeclarations);
      });

      it("recomputes the duplication percentage", () => {
        expect(evidence.duplication.percent).toBe(estimateDuplication(files));
      });

      it("recomputes the secrets count from format, name and entropy evidence", () => {
        const real = detectSecrets(files);
        const fromEvidence = evidence.secrets.formatMatches.length + evidence.secrets.nameMatches.length + evidence.secrets.literals.filter((l) => l.flagged).length;
        expect(fromEvidence).toBe(real.length);
      });
    });
  }

  it("splits a function's decision points into branches and short-circuits", () => {
    const [a] = collectTraceEvidence([{ path: "x.js", content: "function a(x) { if (x && y) { return 1; } return 2; }" }]).functions;
    expect(a).toMatchObject({ name: "a", line: 1, branches: 1, shortCircuits: 1, cc: 3 });
  });

  it("never carries a string literal's text, only its line, length and entropy", () => {
    const serialised = JSON.stringify(collectTraceEvidence(CASES[1]!.files));
    expect(serialised).not.toContain("AKIA");
    expect(serialised).not.toContain("Xk9#");
  });

  it("is deterministic, including the duplication window hash", () => {
    const a = collectTraceEvidence(CASES[2]!.files);
    const b = collectTraceEvidence(CASES[2]!.files);
    expect(a).toEqual(b);
    expect(a.duplication.windowsHash).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
});
