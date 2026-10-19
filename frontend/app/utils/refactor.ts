import type { RefactorResult, RefactorSuggestion } from "~/types/workspace";

// Runs saved before the refactor became multi-issue stored a single flat
// suggestion ({ issue, explanation, before, after }); newer ones store
// { suggestions: [...] }. Reading either shape through here keeps old history
// records viewable and restorable.
export function normalizeRefactor(raw: unknown): RefactorResult {
  const value = raw as Partial<RefactorResult> & Partial<RefactorSuggestion>;
  if (Array.isArray(value?.suggestions)) return { suggestions: value.suggestions };
  if (value && typeof value.before === "string" && typeof value.after === "string") {
    return { suggestions: [value as RefactorSuggestion] };
  }
  return { suggestions: [] };
}
