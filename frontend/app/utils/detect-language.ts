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
  cpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  h: "cpp",
  hpp: "cpp",
  cs: "csharp",
  php: "php",
};

// Content-based detection (hljs.highlightAuto) is unreliable for short or idiom-light
// snippets - e.g. a .ts file with only type annotations and no interfaces/generics/enums
// scores higher as plain JavaScript, which then fails to parse server-side. When the
// filename carries a recognized extension, trust it over content sniffing.
export function detectLanguage(filename: string, code: string): string | null {
  const ext = filename.split(".").pop()?.toLowerCase();
  if (ext && EXTENSION_LANGUAGE_MAP[ext]) return EXTENSION_LANGUAGE_MAP[ext];
  if (!code.trim()) return null;
  const result = hljs.highlightAuto(code, HLJS_LANGUAGES);
  return result.language ?? null;
}

export function highlightCode(code: string, language: string | null): string {
  if (!code) return "";
  try {
    return language ? hljs.highlight(code, { language }).value : hljs.highlightAuto(code).value;
  } catch {
    return code;
  }
}
