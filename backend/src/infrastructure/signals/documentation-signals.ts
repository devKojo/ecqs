import type { SampledFile } from "./sample-parser";
import { parseFiles, namedDescendantsOfType } from "@infra/parsing/ast-utils";

export interface DocumentationSignal {
  documentedDeclarations: number;
  totalDeclarations: number;
  coveragePercent: number;
}

// AST export/declaration-node + adjacent doc-comment pairing (spec §9.6): for
// every function/class node, LanguageProfile.hasLeadingDoc checks the
// language-appropriate doc convention — a leading block comment for
// JS/TS/Java/Go, or a leading docstring statement for Python — instead of a
// line-based lookback regex.
export function computeDocumentationCoverage(files: SampledFile[]): DocumentationSignal {
  const astFiles = parseFiles(files);
  let documented = 0;
  let total = 0;

  for (const file of astFiles) {
    const declarations = namedDescendantsOfType(file.root, [...file.profile.functionNodeTypes, ...file.profile.classNodeTypes]);
    for (const node of declarations) {
      total += 1;
      if (file.profile.hasLeadingDoc(node)) documented += 1;
    }
  }

  const coveragePercent = total === 0 ? 100 : (documented / total) * 100;
  return { documentedDeclarations: documented, totalDeclarations: total, coveragePercent };
}
