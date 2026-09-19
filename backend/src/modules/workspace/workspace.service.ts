import { fetchRawSource, type FetchedSource } from "@infra/net/safe-fetch";
import { runStaticAnalysis, type StaticAnalysisResult } from "@infra/static-analysis/eslint-analyzer";
import { isSnippetLanguageSupported, runSnippet, supportedSnippetLanguages } from "@infra/sandbox/docker-sandbox";
import { compareSnippets, refactorSnippet, type SnippetComparison, type SnippetRefactorSuggestion } from "@infra/ai/code-review-chain";
import type { CompareSnippetsInput } from "./workspace.types";

export async function fetchSource(url: string): Promise<FetchedSource> {
  return fetchRawSource(url);
}

export function analyzeStatic(code: string, language: string): StaticAnalysisResult {
  return runStaticAnalysis(code, language);
}

export interface DynamicAnalysisResult {
  supported: boolean;
  exitCode: number | null;
  output: string;
  durationMs: number;
  timedOut: boolean;
  supportedLanguages: string[];
}

export async function analyzeDynamic(code: string, language: string): Promise<DynamicAnalysisResult> {
  if (!isSnippetLanguageSupported(language)) {
    return {
      supported: false,
      exitCode: null,
      output: "",
      durationMs: 0,
      timedOut: false,
      supportedLanguages: supportedSnippetLanguages(),
    };
  }

  const result = await runSnippet(code, language);
  return { supported: true, ...result, supportedLanguages: supportedSnippetLanguages() };
}

export async function generateSnippetRefactor(code: string, language: string, filename: string): Promise<SnippetRefactorSuggestion> {
  return refactorSnippet(code, language, filename);
}

export async function compareSources(input: CompareSnippetsInput): Promise<SnippetComparison> {
  return compareSnippets(input.sourceA, input.sourceB);
}
