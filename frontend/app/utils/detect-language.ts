import hljs from "highlight.js/lib/core";
import javascript from "highlight.js/lib/languages/javascript";
import typescript from "highlight.js/lib/languages/typescript";
import python from "highlight.js/lib/languages/python";
import xml from "highlight.js/lib/languages/xml";
import css from "highlight.js/lib/languages/css";
import java from "highlight.js/lib/languages/java";
import ruby from "highlight.js/lib/languages/ruby";
import go from "highlight.js/lib/languages/go";
import rust from "highlight.js/lib/languages/rust";
import shell from "highlight.js/lib/languages/shell";
import json from "highlight.js/lib/languages/json";
import cpp from "highlight.js/lib/languages/cpp";
import c from "highlight.js/lib/languages/c";
import csharp from "highlight.js/lib/languages/csharp";
import php from "highlight.js/lib/languages/php";

hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("python", python);
hljs.registerLanguage("xml", xml);
hljs.registerLanguage("css", css);
hljs.registerLanguage("java", java);
hljs.registerLanguage("ruby", ruby);
hljs.registerLanguage("go", go);
hljs.registerLanguage("rust", rust);
hljs.registerLanguage("shell", shell);
hljs.registerLanguage("json", json);
hljs.registerLanguage("cpp", cpp);
hljs.registerLanguage("c", c);
hljs.registerLanguage("csharp", csharp);
hljs.registerLanguage("php", php);

export const HLJS_LANGUAGES = [
  "javascript",
  "typescript",
  "python",
  "xml",
  "css",
  "java",
  "ruby",
  "go",
  "rust",
  "shell",
  "json",
  "cpp",
  "c",
  "csharp",
  "php",
];

export const EXTENSION_LANGUAGE_MAP: Record<string, string> = {
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  py: "python",
  html: "xml",
  htm: "xml",
  xml: "xml",
  css: "css",
  java: "java",
  rb: "ruby",
  go: "go",
  rs: "rust",
  sh: "shell",
  bash: "shell",
  json: "json",
  c: "c",
  h: "c",
  cpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  hxx: "cpp",
  cs: "csharp",
  csproj: "csharp",
  php: "php",
};

// hljs.highlightAuto frequently confuses Java and C# on short snippets - both are
// brace/semicolon C-family languages with a similar-looking `public static void
// main` entry point, and hljs's relevance scoring has no strong signal to break the
// tie. Check a few unambiguous idioms for each before falling back to the generic
// auto-detector, so a plain Java snippet isn't silently sent to the backend
// labelled "csharp" - which has no server-side signal extractor, so real Java
// analysis would never run. Beyond the obvious System.out.println/main/import,
// this also catches the standard java.lang exception names (.NET's BCL uses
// different names for the same concepts - ArgumentException, not
// IllegalArgumentException, etc.), since a perfectly ordinary Java class with
// neither a main method nor any println/import can otherwise have no marker
// at all to go on. (`implements` was considered but dropped - TypeScript uses
// the identical `class Foo implements IBar` shape, so it isn't Java-unique.)
// `namespace X { ... }` is deliberately not a marker here - C++ has
// namespaces too (see CPP_MARKER below), so it isn't unique to C#.
const JAVA_STDLIB_EXCEPTIONS =
  "IllegalArgumentException|IllegalStateException|NullPointerException|ArrayIndexOutOfBoundsException|IndexOutOfBoundsException|ClassCastException|UnsupportedOperationException|NumberFormatException|ConcurrentModificationException|NoSuchElementException";
const JAVA_MARKER = new RegExp(
  `\\bSystem\\s*\\.\\s*(out|err)\\s*\\.\\s*(print|println)\\s*\\(` +
    `|\\bpublic\\s+static\\s+void\\s+main\\s*\\(\\s*String\\s*\\[\\s*\\]` +
    `|^\\s*import\\s+java\\.` +
    `|^\\s*package\\s+[\\w.]+\\s*;` +
    `|\\bnew\\s+(${JAVA_STDLIB_EXCEPTIONS})\\s*\\(` +
    `|\\bcatch\\s*\\(\\s*(${JAVA_STDLIB_EXCEPTIONS})\\b`,
  "m"
);
// Idioms that mark Java without a println/main/import to go on: annotations, `String[]`, `boolean`, `final`
// fields and Java-only generics/collections. (`public class X {` alone is shared with C#, so it is only used
// once C# has been ruled out - see WEAK_JAVA_MARKER.)
const WEAK_JAVA_MARKER =
  /@Override\b|\bString\s*\[\s*\]|\b(?:private|protected|public)\s+(?:static\s+)?final\s+\w|\bboolean\b|\bnew\s+(?:ArrayList|HashMap|HashSet|LinkedList)\s*<|\b(?:List|Map|Set)\s*<[^>\n]+>\s+\w+\s*=|\bpublic\s+(?:abstract\s+)?(?:class|interface|enum)\s+\w+(?:\s+extends\s+\w+)?(?:\s+implements\s+[\w, ]+)?\s*\{/m;
// C: preprocessor includes, printf/scanf, `int main(`, malloc/free - none of which Java or C# use.
const C_MARKER = /^\s*#\s*include\s*[<"]|\b(?:printf|scanf|fprintf|sprintf)\s*\(|\bint\s+main\s*\(|\b(?:malloc|calloc|realloc|free)\s*\(|\btypedef\s+(?:struct|enum|union)\b/m;
const CSHARP_MARKER = /\bConsole\s*\.\s*(Write|WriteLine)\s*\(|^\s*using\s+System(\.\w+)*\s*;/m;

// hljs.highlightAuto also has no strong signal to break the C/C++ tie on
// short snippets - a bare `#include <stdio.h>` C snippet with no C++-only
// construct is genuinely ambiguous and is left to the generic auto-detector
// (which leans C++, a reasonable default since C++ is a near-superset for
// parsing purposes). This only catches unambiguous C++-only constructs so a
// real C++ file isn't misdetected via an overly broad C# marker.
const CPP_MARKER = /\bstd\s*::|\btemplate\s*</m;

// Short JavaScript snippets are routinely misread by hljs.highlightAuto (a bare
// `function add(a, b) { return a + b; }` comes back as CSS, whose brace-and-colon
// shape it resembles). These are idioms that only JavaScript/TypeScript use, so
// they're checked first. A <?php tag means PHP, whose `function` keyword looks the same.
const JS_MARKER =
  /\bfunction\s*\w*\s*\(|=>\s*[{(\w]|\b(?:const|let)\s+[\w{[]+\s*=|\bconsole\.\w+\s*\(|\brequire\(\s*['"]|^\s*import\s[^\n]*\sfrom\s['"]|\bmodule\.exports\b|\bexport\s+(?:default|const|function|class)\b/m;
const TS_MARKER = /:\s*(?:string|number|boolean|void|any|unknown|never)\b|\binterface\s+\w+\s*\{|\bas\s+const\b|\btype\s+\w+\s*=\s*[\w{|(]/m;

// PHP is left out of the generic auto-detector (see below) but its opening tag is unmistakable.
const PHP_MARKER = /<\?php\b/;

// hljs reads a bare `def f():` as Ruby (same `def` keyword). A parenthesised, colon-terminated
// def/class header, `elif`, `from x import y` or the __main__ guard is Python-only.
const PYTHON_MARKER =
  /^\s*def\s+\w+\s*\([^)]*\)\s*(?:->\s*[^:\n]+)?:|^\s*class\s+\w+\s*(?:\([^)]*\))?\s*:\s*$|^\s*elif\b[^\n]*:|^\s*from\s+[\w.]+\s+import\s|\bif\s+__name__\s*==\s*['"]__main__['"]/m;

function sniffConfusableLanguage(code: string): string | null {
  if (PHP_MARKER.test(code)) return "php";
  if (JAVA_MARKER.test(code)) return "java";
  if (CSHARP_MARKER.test(code)) return "csharp";
  if (CPP_MARKER.test(code)) return "cpp";
  if (C_MARKER.test(code)) return "c";
  if (WEAK_JAVA_MARKER.test(code)) return "java";
  if (PYTHON_MARKER.test(code)) return "python";
  if (JS_MARKER.test(code)) return TS_MARKER.test(code) ? "typescript" : "javascript";
  // A type annotation / interface alone (no other JS idiom) is still TypeScript, not CSS.
  if (TS_MARKER.test(code)) return "typescript";
  return null;
}

// php and xml (html) are markup/templating grammars, not general-purpose
// code - none of ECQS's own supported analysis languages are among them,
// and PHP's grammar in particular treats anything outside a literal
// <?php ?> tag as raw HTML, which can silently swallow ordinary code
// punctuation (parentheses, braces, semicolons) from a ordinary, non-PHP
// snippet that just happens to score highest against PHP's loose grammar
// (observed with a marker-light plain JS `for`/`if` loop, which has no
// PHP-only idiom but also nothing distinctly JS about it either). Excluded
// from auto-detection so a generic snippet is never misclassified into one
// of these and visibly corrupted rather than just miscolored.
const AUTO_DETECT_LANGUAGES = HLJS_LANGUAGES.filter((l) => l !== "php" && l !== "xml");

// Content-based detection (hljs.highlightAuto) is unreliable for short or idiom-light
// snippets - e.g. a .ts file with only type annotations and no interfaces/generics/enums
// scores higher as plain JavaScript, which then fails to parse server-side. When the
// filename carries a recognized extension, trust it over content sniffing.
//
// The extension wins in all but a few cases where the content flatly contradicts it - Java code in a .c/.h file,
// or C code in a .java file, which happens when a file is renamed or pasted under the wrong name. Only
// unambiguous markers count (a `#include`, a `System.out.println`), never a hunch.
function extensionContradicted(ext: string, code: string): string | null {
  const mapped = EXTENSION_LANGUAGE_MAP[ext];
  if ((mapped === "c" || mapped === "cpp") && JAVA_MARKER.test(code) && !/^\s*#\s*include\b/m.test(code)) return "java";
  if (mapped === "java" && /^\s*#\s*include\s*[<"]/m.test(code) && !JAVA_MARKER.test(code)) return CPP_MARKER.test(code) ? "cpp" : "c";
  // A .h header is C unless it uses C++-only constructs.
  if (ext === "h" && (CPP_MARKER.test(code) || /\bclass\s+\w+\s*[:{]|\bnamespace\s+\w+/.test(code))) return "cpp";
  return null;
}

export function detectLanguage(filename: string, code: string): string | null {
  const ext = filename.split(".").pop()?.toLowerCase();
  if (ext && EXTENSION_LANGUAGE_MAP[ext]) return extensionContradicted(ext, code) ?? EXTENSION_LANGUAGE_MAP[ext];
  if (!code.trim()) return null;
  const sniffed = sniffConfusableLanguage(code);
  if (sniffed) return sniffed;
  const result = hljs.highlightAuto(code, AUTO_DETECT_LANGUAGES);
  return result.language ?? null;
}

// Escapes text for safe use as HTML, the same five characters highlight.js escapes.
export function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
}

// Always returns HTML-safe markup: callers render it with v-html. highlight.js escapes the source on the success path,
// and the fallback (a language highlight.js does not know, or a failure while highlighting) must escape it too, or
// pasted code containing markup would be injected into the page unescaped.
export function highlightCode(code: string, language: string | null): string {
  if (!code) return "";
  try {
    return language ? hljs.highlight(code, { language }).value : hljs.highlightAuto(code, AUTO_DETECT_LANGUAGES).value;
  } catch {
    return escapeHtml(code);
  }
}
