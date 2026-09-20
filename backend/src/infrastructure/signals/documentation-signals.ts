import type { SampledFile } from "./sample-parser";
import { languageForPath } from "./sample-parser";

// Function/class declarations (JS/TS-focused, per spec §9.6 AST export-node +
// adjacent comment-node pairing — approximated here with a line-based lookback
// for a preceding doc comment, since no AST parse is run on every language).
const DECLARATION = /^\s*(export\s+)?(default\s+)?(async\s+)?(function\s+\w|class\s+\w|const\s+\w+\s*=\s*(async\s*)?\()/;
const DOC_COMMENT_END = /\*\/\s*$/;
const LINE_COMMENT = /^\s*\/\//;

export interface DocumentationSignal {
  documentedDeclarations: number;
  totalDeclarations: number;
  coveragePercent: number;
}

export function computeDocumentationCoverage(files: SampledFile[]): DocumentationSignal {
  let documented = 0;
  let total = 0;

  for (const file of files) {
    if (!languageForPath(file.path)) continue; // JS/TS-focused declaration pattern above
    const lines = file.content.split("\n");
    lines.forEach((line, idx) => {
      if (!DECLARATION.test(line)) return;
      total += 1;

      // Walk upward past blank lines and single-line comments looking for a
      // /** ... */ block comment terminator.
      for (let back = idx - 1; back >= 0 && back >= idx - 15; back--) {
        const prev = lines[back]!;
        if (prev.trim() === "" || LINE_COMMENT.test(prev)) continue;
        if (DOC_COMMENT_END.test(prev)) documented += 1;
        break;
      }
    });
  }

  const coveragePercent = total === 0 ? 100 : (documented / total) * 100;
  return { documentedDeclarations: documented, totalDeclarations: total, coveragePercent };
}
