import type Parser from "tree-sitter";

export type CanonicalLanguage = "javascript" | "typescript" | "tsx" | "jsx" | "python" | "java" | "go" | "c" | "cpp" | "csharp" | "php";

// Lazily require()d so a missing/failed-to-build native grammar for one
// language doesn't prevent the others from loading.
const GRAMMAR_LOADERS: Record<CanonicalLanguage, () => unknown> = {
  javascript: () => require("tree-sitter-javascript"),
  jsx: () => require("tree-sitter-javascript"), // JSX is a syntactic subset the JS grammar already parses
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  typescript: () => require("tree-sitter-typescript").typescript,
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  tsx: () => require("tree-sitter-typescript").tsx,
  python: () => require("tree-sitter-python"),
  java: () => require("tree-sitter-java"),
  go: () => require("tree-sitter-go"),
  c: () => require("tree-sitter-c"),
  cpp: () => require("tree-sitter-cpp"),
  csharp: () => require("tree-sitter-c-sharp"),
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  php: () => require("tree-sitter-php").php, // the full grammar: handles <?php blocks interleaved with HTML
};

const grammarCache = new Map<CanonicalLanguage, unknown | null>();

export function loadGrammar(language: CanonicalLanguage): unknown | null {
  if (grammarCache.has(language)) return grammarCache.get(language)!;

  let grammar: unknown | null;
  try {
    grammar = GRAMMAR_LOADERS[language]();
  } catch {
    grammar = null; // grammar failed to load (e.g. native build issue) — caller degrades gracefully
  }
  grammarCache.set(language, grammar);
  return grammar;
}

const parserCache = new Map<CanonicalLanguage, Parser | null>();

export function getParserFor(language: CanonicalLanguage): Parser | null {
  if (parserCache.has(language)) return parserCache.get(language)!;

  const grammar = loadGrammar(language);
  if (!grammar) {
    parserCache.set(language, null);
    return null;
  }

  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const TSParser = require("tree-sitter");
  const parser = new TSParser() as Parser;
  parser.setLanguage(grammar as never);
  parserCache.set(language, parser);
  return parser;
}
