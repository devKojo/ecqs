import { Linter } from "eslint";
import { isParseableLanguage } from "@infra/parsing/parser";
import { findSyntaxErrors } from "./syntax-check";
// eslint-disable-next-line @typescript-eslint/no-var-requires
const tsParser = require("@typescript-eslint/parser");

export interface StaticFinding {
  line: number;
  column: number;
  ruleId: string | null;
  severity: "warning" | "error";
  message: string;
}

export interface StaticAnalysisResult {
  supported: boolean;
  findings: StaticFinding[];
}

// A hand-picked set of core ESLint rules that need no plugins and catch real
// bugs (undefined refs, unreachable code, duplicate keys, etc.), not a
// project's full configured ruleset.
const CORE_RULES: Linter.RulesRecord = {
  "no-undef": "error",
  "no-unused-vars": "warn",
  "no-redeclare": "error",
  "no-dupe-keys": "error",
  "no-dupe-args": "error",
  "no-unreachable": "error",
  "no-const-assign": "error",
  "no-cond-assign": "error",
  "no-debugger": "warn",
  "no-eval": "warn",
  eqeqeq: "warn",
  "no-var": "warn",
};

const linter = new Linter();
linter.defineParser("ts-parser", tsParser);

// Languages ESLint can lint (rule findings). Every language the platform parses (tree-sitter) is "supported" by
// the static-analysis pipeline as a whole - see STATIC_ANALYSIS_LANGUAGES in workspace.service.ts.
const SUPPORTED_LANGUAGES = new Set(["javascript", "typescript", "jsx", "tsx"]);

export function isStaticAnalysisLanguageSupported(language: string): boolean {
  return SUPPORTED_LANGUAGES.has(language.toLowerCase());
}

export function runStaticAnalysis(code: string, language: string): StaticAnalysisResult {
  const lang = language.toLowerCase();
  if (!SUPPORTED_LANGUAGES.has(lang)) {
    // No ESLint for this language, but a syntax error is still a finding (tree-sitter grammar).
    const syntaxFindings = findSyntaxErrors(code, lang);
    return { supported: isParseableLanguage(lang), findings: syntaxFindings };
  }

  const isTs = lang === "typescript" || lang === "tsx";
  const messages = linter.verify(code, {
    parser: isTs ? "ts-parser" : undefined,
    parserOptions: { ecmaVersion: 2022, sourceType: "module", ecmaFeatures: { jsx: true } },
    env: { es2022: true, browser: true, node: true },
    rules: CORE_RULES,
  });

  return {
    supported: true,
    findings: messages.map((m: Linter.LintMessage) => ({
      line: m.line,
      column: m.column,
      ruleId: m.ruleId,
      severity: m.severity === 2 ? "error" : "warning",
      message: m.message,
    })),
  };
}
