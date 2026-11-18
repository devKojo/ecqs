import type Parser from "tree-sitter";
import { getParserFor, type CanonicalLanguage } from "./grammars";

// Guard against pathological/huge single-file samples. Sized above the Workspace limit of 200,000 characters at the
// worst case of 4 UTF-8 bytes per character (800,000 bytes), so no accepted source is silently skipped.
const MAX_SOURCE_BYTES = 1_000_000;

// node-tree-sitter reads its input through a fixed 32 KiB buffer unless told otherwise and throws "Invalid argument"
// for anything longer. That used to be swallowed below, so every AST signal silently vanished for sources above ~32 KB
// and the score came out too high. Size the buffer to the input instead.
const MIN_BUFFER_SIZE = 1024 * 1024;

const SUPPORTED_LANGUAGES = new Set<string>(["javascript", "typescript", "tsx", "jsx", "python", "java", "go", "c", "cpp", "csharp", "php"]);

export function isParseableLanguage(language: string | null): language is CanonicalLanguage {
  return language !== null && SUPPORTED_LANGUAGES.has(language);
}

// A static analysis runs about nine extractors over the same source, and each used to parse it again. For a 200,000
// character source that was most of the request. Keep the most recent successful parse so repeated calls for the same
// text and language reuse it. The extractors only read the tree, and one entry bounds the memory held.
let lastParse: { content: string; language: string; tree: Parser.Tree } | null = null;

// Pathological input (for example tens of thousands of adjacent quote characters) makes tree-sitter's error recovery
// run in time that grows with the square of the input, and the parse is synchronous native code, so one request used
// to block the whole API for over a minute. A parse that exceeds this budget is abandoned.
const PARSE_BUDGET_MICROS = (Number(process.env.PARSE_BUDGET_SECONDS) || 3) * 1_000_000;

// Thrown for a source whose parse was abandoned for exceeding the budget; callers surface it as "too complex".
export class SourceTooComplexError extends Error {
  constructor() {
    super("This source is too complex to analyse: parsing it took too long. Try a smaller or simpler file.");
  }
}

let lastTimedOut: { content: string; language: string } | null = null;

// Throws SourceTooComplexError when `content` is a parseable language whose parse exceeded the budget; otherwise a no-op.
export function assertWithinParseBudget(content: string, language: string): void {
  if (!isParseableLanguage(language)) return;
  parse(content, language);
  if (lastTimedOut && lastTimedOut.language === language && lastTimedOut.content === content) throw new SourceTooComplexError();
}

// Never throws: returns null for an unsupported language, an unavailable
// grammar, or a parse that produced no usable tree, so every caller can
// degrade the same way the old `try { ... } catch { continue }` extractors did.
export function parse(content: string, language: string): Parser.Tree | null {
  if (!isParseableLanguage(language)) return null;
  if (lastParse && lastParse.language === language && lastParse.content === content) return lastParse.tree;
  if (lastTimedOut && lastTimedOut.language === language && lastTimedOut.content === content) return null;
  if (Buffer.byteLength(content, "utf8") > MAX_SOURCE_BYTES) return null;

  const parser = getParserFor(language);
  if (!parser) return null;

  try {
    parser.setTimeoutMicros(PARSE_BUDGET_MICROS);
    const tree = parser.parse(content, undefined, { bufferSize: Math.max(MIN_BUFFER_SIZE, content.length * 2) });
    if (!tree) {
      // Budget exceeded: tree-sitter returns nothing. Reset so the next parse starts clean instead of resuming this one.
      parser.reset();
      lastTimedOut = { content, language };
      return null;
    }
    lastTimedOut = null;
    lastParse = { content, language, tree };
    return tree;
  } catch (err) {
    // Never throws to the caller, but a parse that fails on a language we do support is a defect, not a normal
    // outcome, so make it visible instead of letting the signals disappear silently.
    console.error(`tree-sitter failed to parse a ${language} source of ${content.length} characters`, err);
    return null;
  }
}
