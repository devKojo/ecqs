import type Parser from "tree-sitter";
import { getParserFor, type CanonicalLanguage } from "./grammars";

const MAX_SOURCE_BYTES = 500_000; // guard against pathological/huge single-file samples

const SUPPORTED_LANGUAGES = new Set<string>(["javascript", "typescript", "tsx", "jsx", "python", "java", "go", "c", "cpp", "csharp", "php"]);

export function isParseableLanguage(language: string | null): language is CanonicalLanguage {
  return language !== null && SUPPORTED_LANGUAGES.has(language);
}

// Never throws: returns null for an unsupported language, an unavailable
// grammar, or a parse that produced no usable tree, so every caller can
// degrade the same way the old `try { ... } catch { continue }` extractors did.
export function parse(content: string, language: string): Parser.Tree | null {
  if (!isParseableLanguage(language)) return null;
  if (Buffer.byteLength(content, "utf8") > MAX_SOURCE_BYTES) return null;

  const parser = getParserFor(language);
  if (!parser) return null;

  try {
    return parser.parse(content);
  } catch {
    return null;
  }
}
