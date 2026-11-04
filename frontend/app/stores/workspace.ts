import { defineStore } from "pinia";
import type { Trace } from "~/types/trace";
import type { CompareResult, DynamicResult, RefactorResult, Side, StaticResult } from "~/types/workspace";

export type InputMode = "paste" | "file" | "zip" | "url";
export type SideKey = "A" | "B";

export interface WorkspaceRunSource {
  filename: string;
  language: string;
  code: string;
}

export interface WorkspaceRunDTO {
  id: string;
  kind: "static" | "dynamic" | "compare" | "refactor";
  sourceA: WorkspaceRunSource;
  sourceB: WorkspaceRunSource | null;
  result: unknown;
  trace?: Trace | null;
  createdAt: string;
}

const STORAGE_KEY = "ecqs.workspace";
const PERSIST_DEBOUNCE_MS = 400;

const emptySide = (name: string): Side => ({ filename: name, code: "", language: null, manualLanguage: null });

// The Code Comparison Workspace's state lives here rather than inside the page
// component so navigating to another page and back (History, Weight Profiles,
// ...) doesn't wipe the editors and results. It is also mirrored to
// sessionStorage so a refresh keeps it, and cleared on logout.
//
// Callers hold on to the nested objects (sourceA, staticResults, ...) and
// mutate them in place - never reassign them - so use the setters below.
export const useWorkspaceStore = defineStore("workspace", {
  state: () => ({
    sourceA: emptySide("source_a.txt"),
    sourceB: emptySide("source_b.txt"),
    inputMode: "paste" as InputMode,
    urlA: "",
    urlB: "",
    staticResults: { A: null, B: null } as { A: StaticResult | null; B: StaticResult | null },
    dynamicResults: { A: null, B: null } as { A: DynamicResult | null; B: DynamicResult | null },
    refactorResult: null as RefactorResult | null,
    compareResult: null as CompareResult | null,
    refactorSide: "A" as SideKey,
    weightProfileId: null as string | null,
    hydrated: false,
  }),
  getters: {
    hasContent: (state) =>
      state.sourceA.code.trim().length > 0 ||
      state.sourceB.code.trim().length > 0 ||
      Boolean(state.staticResults.A || state.staticResults.B || state.dynamicResults.A || state.dynamicResults.B || state.refactorResult || state.compareResult),
  },
  actions: {
    // Restores the sessionStorage snapshot once per page load and starts
    // mirroring subsequent changes. Client-only: sessionStorage doesn't exist
    // during SSR.
    hydrate() {
      if (import.meta.server || this.hydrated) return;
      this.hydrated = true;
      try {
        const raw = sessionStorage.getItem(STORAGE_KEY);
        if (raw && !this.hasContent) this.$patch(JSON.parse(raw));
      } catch {
        // corrupt/unavailable storage just means we start empty
      }

      let timer: ReturnType<typeof setTimeout> | null = null;
      // detached: otherwise Pinia unbinds the subscription when the page that
      // first mounted it unmounts, and edits after navigating away and back
      // would silently stop being saved.
      this.$subscribe(
        () => {
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => {
            try {
              const { hydrated: _hydrated, ...snapshot } = this.$state;
              sessionStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
            } catch {
              // quota exceeded / private mode - in-memory state still works
            }
          }, PERSIST_DEBOUNCE_MS);
        },
        { detached: true }
      );
    },

    clearResults() {
      this.staticResults.A = null;
      this.staticResults.B = null;
      this.dynamicResults.A = null;
      this.dynamicResults.B = null;
      this.refactorResult = null;
      this.compareResult = null;
    },

    // Wipes sources and results (keeps the chosen weight profile).
    clearWorkspace() {
      Object.assign(this.sourceA, emptySide("source_a.txt"));
      Object.assign(this.sourceB, emptySide("source_b.txt"));
      this.urlA = "";
      this.urlB = "";
      this.refactorSide = "A";
      this.clearResults();
    },

    // Puts a saved run back into the workspace exactly as it was analysed:
    // its source code, the language it was analysed as, and its result.
    loadRun(run: WorkspaceRunDTO) {
      const toSide = (source: WorkspaceRunSource): Side => ({
        filename: source.filename,
        code: source.code,
        language: source.language,
        // Pin the language so auto-detection can't change how it's analysed.
        manualLanguage: source.language,
      });

      this.clearWorkspace();
      this.inputMode = "paste";
      Object.assign(this.sourceA, toSide(run.sourceA));
      if (run.sourceB) Object.assign(this.sourceB, toSide(run.sourceB));

      // A reopened run carries its stored trace, or says it predates tracing. It is never rebuilt from the result.
      const traced = { runId: run.id, trace: run.trace ?? null, ...(run.trace ? {} : { traceMissing: "legacy" as const }) };
      switch (run.kind) {
        case "static":
          this.staticResults.A = { ...(run.result as StaticResult), ...traced };
          break;
        case "dynamic":
          this.dynamicResults.A = { ...(run.result as DynamicResult), ...traced };
          break;
        case "refactor":
          this.refactorResult = { ...normalizeRefactor(run.result), ...traced };
          break;
        case "compare":
          this.compareResult = { ...(run.result as CompareResult), ...traced };
          break;
      }
    },
  },
});
