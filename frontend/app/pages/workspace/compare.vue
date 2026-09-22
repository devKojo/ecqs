<script setup lang="ts">
import JSZip from "jszip";
import { insertConflictMarkers, hasConflictMarkers, resolveConflictMarkers } from "~/utils/merge-markers";

definePageMeta({ middleware: "auth", layout: "app" });
useHead({ title: "Code Comparison Workspace | ECQS" });

interface Side {
  filename: string;
  code: string;
  language: string | null;
  // Set once the user manually picks a language from the badge dropdown -
  // CodeEditorPanel then uses this instead of auto-detection until the user
  // switches back to "Auto-detect" (null), so a wrong guess (or a language
  // the heuristics simply can't tell apart, like plain C vs C++) can always
  // be corrected for accurate parsing.
  manualLanguage: string | null;
}

interface StaticFinding {
  line: number;
  column: number;
  ruleId: string | null;
  severity: "warning" | "error";
  message: string;
}
interface OwaspFinding {
  owaspCategory: string;
  cweId: string;
  line: number;
  snippet: string;
  remediationHint: string;
}
interface SecretFinding {
  line: number;
  kind: string;
  snippet: string;
}
interface DependencyVulnerability {
  id: string;
  summary: string;
  severity: string;
}
interface DependencyVulnerabilityResult {
  package: string;
  version: string;
  ecosystem: string;
  vulnerabilities: DependencyVulnerability[];
}
interface EcqsBreakdownEntry {
  value: number;
  weight: number;
  contribution: number;
  interpretation: string;
}
interface EcqsMethodology {
  description: string;
  weights: Record<string, number>;
  benchmarks: { min: number; label: string }[];
  componentDescriptions: Record<string, string>;
  metricDescriptions: Record<string, string>;
}
interface StaticResult {
  supported: boolean;
  findings: StaticFinding[];
  security: {
    owaspFindings: OwaspFinding[];
    secrets: SecretFinding[];
    dependencyVulnerabilities: DependencyVulnerabilityResult[];
  };
  signals: {
    avgCyclomaticComplexity: number;
    maxCyclomaticComplexity: number;
    duplicationPercent: number;
    avgFunctionLength: number;
    docCoveragePercent: number;
    errorHandlingCoveragePercent: number;
    loggingCoveragePercent: number;
  };
  ecqs: {
    score: number;
    interpretation: string;
    methodology: EcqsMethodology;
    breakdown: Record<string, EcqsBreakdownEntry>;
  };
}
interface DynamicResult {
  supported: boolean;
  exitCode: number | null;
  output: string;
  durationMs: number;
  timedOut: boolean;
  supportedLanguages: string[];
}
interface RefactorResult {
  issue: string;
  explanation: string;
  before: string;
  after: string;
}
interface EcqsReport {
  score: number;
  interpretation: string;
  methodology: EcqsMethodology;
  breakdown: Record<string, EcqsBreakdownEntry>;
}
interface CompareResult {
  winner: "A" | "B" | "tie";
  summary: string;
  differences: string[];
  refactorQuality: { A: EcqsReport; B: EcqsReport };
  staticRunId: { A: string | null; B: string | null };
  runId: string | null;
}
interface SupportedLanguagesInfo {
  staticAnalysisLanguages: { key: string; label: string }[];
  dependencyManifests: { ecosystem: string; filename: string; label: string }[];
  dynamicExecutionLanguages: string[];
}

const { request } = useApi();

const supportedLanguages = ref<SupportedLanguagesInfo | null>(null);
const showManifestDetails = ref(false);

// Miller's Law: cap the always-visible language row at 5 tabs so the bar
// reads as one glanceable chunk instead of a wall of badges — the rest fold
// behind a single "+N more" chip (Jakob's Law: the same overflow pattern
// GitHub topic lists / Trello labels already use, so no one has to learn a
// new interaction) rather than growing the row indefinitely.
const VISIBLE_LANGUAGE_COUNT = 5;
const languagesMenuOpen = ref(false);
const visibleLanguages = computed(() => supportedLanguages.value?.staticAnalysisLanguages.slice(0, VISIBLE_LANGUAGE_COUNT) ?? []);
const overflowLanguages = computed(() => supportedLanguages.value?.staticAnalysisLanguages.slice(VISIBLE_LANGUAGE_COUNT) ?? []);

onMounted(async () => {
  try {
    supportedLanguages.value = await request<SupportedLanguagesInfo>("/workspace/supported-languages");
  } catch {
    // purely informational - a fetch failure just means the indicator stays hidden
  }
});

const sourceA = reactive<Side>({ filename: "source_a.txt", code: "", language: null, manualLanguage: null });
const sourceB = reactive<Side>({ filename: "source_b.txt", code: "", language: null, manualLanguage: null });

type InputMode = "paste" | "file" | "zip" | "url";
const inputMode = ref<InputMode>("paste");

const urlA = ref("");
const urlB = ref("");
const fetchingUrl = reactive({ A: false, B: false });
const urlError = reactive<{ A: string; B: string }>({ A: "", B: "" });

const staticResults = reactive<{ A: StaticResult | null; B: StaticResult | null }>({ A: null, B: null });
const dynamicResults = reactive<{ A: DynamicResult | null; B: DynamicResult | null }>({ A: null, B: null });
const refactorResult = ref<RefactorResult | null>(null);
const compareResult = ref<CompareResult | null>(null);

const runningStatic = ref(false);
const runningDynamic = ref(false);
const runningRefactor = ref(false);
const runningCompare = ref(false);
const refactorSide = ref<"A" | "B">("A");
const actionError = ref("");

const bothLoaded = computed(() => sourceA.code.trim().length > 0 && sourceB.code.trim().length > 0);
const anyLoaded = computed(() => sourceA.code.trim().length > 0 || sourceB.code.trim().length > 0);

function setMode(mode: InputMode) {
  inputMode.value = mode;
}

async function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

async function onUploadFile(side: "A" | "B", event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;
  const text = await readFileAsText(file);
  const target = side === "A" ? sourceA : sourceB;
  target.code = text;
  target.filename = file.name;
}

async function onUploadZip(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;

  const zip = await JSZip.loadAsync(file);
  const entries = Object.values(zip.files).filter((f) => !f.dir);
  if (entries.length === 0) {
    actionError.value = "ZIP file contains no files.";
    return;
  }

  const [first, second] = entries;
  if (first) {
    sourceA.code = await first.async("text");
    sourceA.filename = first.name.split("/").pop() || first.name;
  }
  if (second) {
    sourceB.code = await second.async("text");
    sourceB.filename = second.name.split("/").pop() || second.name;
  }
  actionError.value = entries.length > 2 ? "ZIP had more than 2 files — only the first two were used." : "";
}

async function fetchFromUrl(side: "A" | "B") {
  const url = side === "A" ? urlA.value : urlB.value;
  if (!url.trim()) return;
  urlError[side] = "";
  fetchingUrl[side] = true;
  try {
    const result = await request<{ filename: string; content: string }>("/workspace/fetch-source", {
      method: "POST",
      body: { url },
    });
    const target = side === "A" ? sourceA : sourceB;
    target.code = result.content;
    target.filename = result.filename;
  } catch (err) {
    urlError[side] = err instanceof Error ? err.message : "Failed to fetch source";
  } finally {
    fetchingUrl[side] = false;
  }
}

// CodeEditorPanel emits the language that should actually be sent to the
// backend - either its own auto-detection, or the side's manualLanguage
// override if one is set (see the `effectiveLanguage` computed there).
function onLanguageDetected(side: "A" | "B", language: string) {
  (side === "A" ? sourceA : sourceB).language = language;
}

// Colors the score/interpretation consistently with the same 4-tier
// benchmark the backend uses to derive the "interpretation" string
// (workspace.service.ts's ECQS_SCORE_BENCHMARKS) — one color scale, driven
// by the same thresholds, instead of a separate hardcoded numeric cutoff.
function interpretationColor(interpretation: string) {
  if (interpretation === "Excellent") return "text-primary";
  if (interpretation === "Good") return "text-primary";
  if (interpretation === "Fair") return "text-tertiary";
  return "text-error";
}

type SectionKey = "breakdown" | "methodology" | "summary" | "security" | "eslint";
const sectionOpen = reactive<Record<"A" | "B", Record<SectionKey, boolean>>>({
  A: { breakdown: false, methodology: false, summary: true, security: true, eslint: true },
  B: { breakdown: false, methodology: false, summary: true, security: true, eslint: true },
});
function toggleSection(side: "A" | "B", section: SectionKey) {
  sectionOpen[side][section] = !sectionOpen[side][section];
}

const reportRefs = reactive<{ A: HTMLElement | null; B: HTMLElement | null }>({ A: null, B: null });
function setReportRef(side: "A" | "B", el: Element | null) {
  reportRefs[side] = el as HTMLElement | null;
}

const exportingPdf = reactive<{ A: boolean; B: boolean }>({ A: false, B: false });

const maximized = reactive<{ static: { A: boolean; B: boolean }; dynamic: { A: boolean; B: boolean } }>({
  static: { A: false, B: false },
  dynamic: { A: false, B: false },
});
function openMaximized(kind: "static" | "dynamic", side: "A" | "B") {
  maximized[kind][side] = true;
}
function closeMaximized(kind: "static" | "dynamic", side: "A" | "B") {
  maximized[kind][side] = false;
}

type ResultKind = "static" | "dynamic" | "compare" | "refactor";

// Starting a different type of analysis clears every other type's result
// from view - the workspace only ever shows one train of thought at a time
// instead of accumulating stale cards from earlier runs.
function clearResultsExcept(kind: ResultKind) {
  if (kind !== "static") {
    staticResults.A = null;
    staticResults.B = null;
    maximized.static.A = false;
    maximized.static.B = false;
  }
  if (kind !== "dynamic") {
    dynamicResults.A = null;
    dynamicResults.B = null;
    maximized.dynamic.A = false;
    maximized.dynamic.B = false;
  }
  if (kind !== "compare") compareResult.value = null;
  if (kind !== "refactor") refactorResult.value = null;
}

const drawerOpen = ref(false);
const hasDrawerContent = computed(() => !!compareResult.value || !!refactorResult.value);

// Drag-resizable drawer width - the drawer is anchored to the right edge, so
// dragging the handle just recomputes width from the pointer's distance to
// the viewport's right edge. Transition is suspended for the width property
// while dragging (see isResizingDrawer) so the resize tracks the pointer
// exactly instead of chasing it through the drawer's normal open/close
// animation easing.
const DRAWER_MIN_WIDTH = 360;
const DRAWER_MAX_WIDTH = 900;
const drawerWidth = ref(440);
const isResizingDrawer = ref(false);

function startDrawerResize(event: MouseEvent) {
  event.preventDefault();
  isResizingDrawer.value = true;

  function onMove(moveEvent: MouseEvent) {
    const proposed = window.innerWidth - moveEvent.clientX;
    drawerWidth.value = Math.min(DRAWER_MAX_WIDTH, Math.max(DRAWER_MIN_WIDTH, proposed));
  }
  function onUp() {
    isResizingDrawer.value = false;
    window.removeEventListener("mousemove", onMove);
    window.removeEventListener("mouseup", onUp);
  }
  window.addEventListener("mousemove", onMove);
  window.addEventListener("mouseup", onUp);
}

const COMPONENT_ROWS: { key: string; label: string }[] = [
  { key: "maintainability", label: "Maintainability" },
  { key: "architecturalIntegrity", label: "Architectural Integrity" },
  { key: "security", label: "Security" },
  { key: "testing", label: "Testing" },
  { key: "documentation", label: "Documentation" },
  { key: "performance", label: "Performance" },
];
const showRefactorBreakdown = reactive<{ A: boolean; B: boolean }>({ A: false, B: false });
const compareSectionRef = ref<HTMLElement | null>(null);
const exportingComparePdf = ref(false);
const refactorSectionRef = ref<HTMLElement | null>(null);
const exportingRefactorPdf = ref(false);
const refactorFullscreen = ref(false);

async function exportComparePdf() {
  const el = compareSectionRef.value;
  if (!el || !compareResult.value) return;
  exportingComparePdf.value = true;
  const previousBreakdownState = { ...showRefactorBreakdown };
  showRefactorBreakdown.A = true;
  showRefactorBreakdown.B = true;
  await nextTick();
  try {
    await exportElementToPdf({
      el,
      filename: "ecqs-source-comparison.pdf",
      title: "ECQS Source Comparison",
      subtitleLines: [`Source A — ${sourceA.filename}  ·  Source B — ${sourceB.filename}`, `Generated ${new Date().toLocaleString()}`],
    });
  } finally {
    Object.assign(showRefactorBreakdown, previousBreakdownState);
    exportingComparePdf.value = false;
  }
}

// Whether each side's editor currently has an unresolved refactor conflict
// block in it, so the "Accept Refactor" / "Keep Original" toolbar only
// shows up where there's actually something to resolve.
const editorHasConflict = computed(() => ({ A: hasConflictMarkers(sourceA.code), B: hasConflictMarkers(sourceB.code) }));

// Undo/redo for the resolve-in-editor workflow specifically (inserting a
// conflict block, then accepting/keeping a side) - these are programmatic
// code.value swaps, not real keystrokes, so the textarea's own native
// browser undo never sees them and can't undo them. A snapshot is pushed
// immediately before each such mutation; undoing pops it back and files the
// pre-undo code away in `future` so redo can restore it.
interface EditHistoryState { past: string[]; future: string[] }
const editHistory = reactive<{ A: EditHistoryState; B: EditHistoryState }>({
  A: { past: [], future: [] },
  B: { past: [], future: [] },
});
const canUndo = computed(() => ({ A: editHistory.A.past.length > 0, B: editHistory.B.past.length > 0 }));
const canRedo = computed(() => ({ A: editHistory.A.future.length > 0, B: editHistory.B.future.length > 0 }));

function recordHistory(side: "A" | "B", previousCode: string) {
  editHistory[side].past.push(previousCode);
  editHistory[side].future = [];
}

function undoEdit(side: "A" | "B") {
  const hist = editHistory[side];
  const previous = hist.past.pop();
  if (previous === undefined) return;
  const target = side === "A" ? sourceA : sourceB;
  hist.future.push(target.code);
  target.code = previous;
}

function redoEdit(side: "A" | "B") {
  const hist = editHistory[side];
  const next = hist.future.pop();
  if (next === undefined) return;
  const target = side === "A" ? sourceA : sourceB;
  hist.past.push(target.code);
  target.code = next;
}

// Inserts the refactor suggestion into the target side's editor as a git-
// style merge conflict, in place of the exact `before` snippet - the user
// then resolves it with Accept Refactor / Keep Original, same vocabulary
// as an IDE's merge editor, instead of the suggestion being silently
// applied sight-unseen.
function applyRefactorToEditor() {
  if (!refactorResult.value) return;
  const side = refactorSide.value;
  const target = side === "A" ? sourceA : sourceB;

  const merged = insertConflictMarkers(target.code, refactorResult.value.before, refactorResult.value.after);
  if (merged === null) {
    actionError.value = `Could not locate the exact snippet in Source ${side}'s current code — it may have changed since this refactor was generated.`;
    return;
  }
  actionError.value = "";
  recordHistory(side, target.code);
  target.code = merged;
}

function resolveEditorConflict(side: "A" | "B", accept: "original" | "refactored") {
  const target = side === "A" ? sourceA : sourceB;
  recordHistory(side, target.code);
  target.code = resolveConflictMarkers(target.code, accept);
}

async function exportRefactorPdf() {
  const el = refactorSectionRef.value;
  if (!el || !refactorResult.value) return;
  exportingRefactorPdf.value = true;
  try {
    await exportElementToPdf({
      el,
      filename: `ecqs-refactor-source-${refactorSide.value}.pdf`,
      title: "ECQS Refactor Suggestion",
      subtitleLines: [`Source ${refactorSide.value} — ${(refactorSide.value === "A" ? sourceA : sourceB).filename}`, `Generated ${new Date().toLocaleString()}`],
    });
  } finally {
    exportingRefactorPdf.value = false;
  }
}

async function exportStaticAnalysisPdf(side: "A" | "B") {
  const el = reportRefs[side];
  const result = staticResults[side];
  if (!el || !result) return;
  exportingPdf[side] = true;

  // The exported PDF must always show every section regardless of what the
  // reader happens to have collapsed on screen — expand everything, wait for
  // the DOM to update, capture, then restore whatever state the user had.
  const previousSectionState = { ...sectionOpen[side] };
  (Object.keys(sectionOpen[side]) as SectionKey[]).forEach((key) => (sectionOpen[side][key] = true));
  await nextTick();

  try {
    await exportElementToPdf({
      el,
      filename: `ecqs-report-source-${side}.pdf`,
      title: "ECQS Snippet Report",
      subtitleLines: [`Source ${side} — ${(side === "A" ? sourceA : sourceB).filename}`, `Generated ${new Date().toLocaleString()}`],
    });
  } finally {
    Object.assign(sectionOpen[side], previousSectionState);
    exportingPdf[side] = false;
  }
}

async function runStaticAnalysis() {
  actionError.value = "";
  clearResultsExcept("static");
  runningStatic.value = true;
  try {
    const jobs: Promise<void>[] = [];
    if (sourceA.code.trim()) {
      jobs.push(
        request<StaticResult>("/workspace/static-analysis", {
          method: "POST",
          body: { code: sourceA.code, language: sourceA.language ?? "plaintext", filename: sourceA.filename },
        }).then((r) => {
          staticResults.A = r;
        })
      );
    }
    if (sourceB.code.trim()) {
      jobs.push(
        request<StaticResult>("/workspace/static-analysis", {
          method: "POST",
          body: { code: sourceB.code, language: sourceB.language ?? "plaintext", filename: sourceB.filename },
        }).then((r) => {
          staticResults.B = r;
        })
      );
    }
    await Promise.all(jobs);
  } catch (err) {
    actionError.value = err instanceof Error ? err.message : "Static analysis failed";
  } finally {
    runningStatic.value = false;
  }
}

async function runDynamicAnalysis() {
  actionError.value = "";
  clearResultsExcept("dynamic");
  runningDynamic.value = true;
  try {
    const jobs: Promise<void>[] = [];
    if (sourceA.code.trim()) {
      jobs.push(
        request<DynamicResult>("/workspace/dynamic-analysis", {
          method: "POST",
          body: { code: sourceA.code, language: sourceA.language ?? "plaintext" },
        }).then((r) => {
          dynamicResults.A = r;
        })
      );
    }
    if (sourceB.code.trim()) {
      jobs.push(
        request<DynamicResult>("/workspace/dynamic-analysis", {
          method: "POST",
          body: { code: sourceB.code, language: sourceB.language ?? "plaintext" },
        }).then((r) => {
          dynamicResults.B = r;
        })
      );
    }
    await Promise.all(jobs);
  } catch (err) {
    actionError.value = err instanceof Error ? err.message : "Dynamic analysis failed";
  } finally {
    runningDynamic.value = false;
  }
}

async function runRefactor() {
  const side = refactorSide.value;
  const source = side === "A" ? sourceA : sourceB;
  if (!source.code.trim()) return;
  actionError.value = "";
  clearResultsExcept("refactor");
  runningRefactor.value = true;
  try {
    refactorResult.value = await request<RefactorResult>("/workspace/refactor", {
      method: "POST",
      body: { code: source.code, language: source.language ?? "plaintext", filename: source.filename },
    });
    drawerOpen.value = true;
  } catch (err) {
    actionError.value = err instanceof Error ? err.message : "Refactor generation failed";
  } finally {
    runningRefactor.value = false;
  }
}

async function runCompare() {
  if (!bothLoaded.value) return;
  actionError.value = "";
  clearResultsExcept("compare");
  runningCompare.value = true;
  try {
    compareResult.value = await request<CompareResult>("/workspace/compare", {
      method: "POST",
      body: {
        sourceA: { code: sourceA.code, language: sourceA.language ?? "plaintext", filename: sourceA.filename },
        sourceB: { code: sourceB.code, language: sourceB.language ?? "plaintext", filename: sourceB.filename },
      },
    });
    drawerOpen.value = true;
  } catch (err) {
    actionError.value = err instanceof Error ? err.message : "Comparison failed";
  } finally {
    runningCompare.value = false;
  }
}
</script>

<template>
  <div class="flex flex-col gap-4 -m-margin p-margin pb-24 min-h-[calc(100vh-64px)]">
    <div class="flex items-start justify-between gap-4">
      <div>
        <h1 class="font-display-lg text-display-lg text-on-surface mb-1">Code Comparison Workspace</h1>
        <p class="text-body-sm text-on-surface-variant">Paste, upload, or link two code sources for pairwise AI comparison and per-side analysis.</p>
      </div>
      <NuxtLink
        to="/workspace/history"
        class="shrink-0 px-3 py-2 rounded-lg border border-outline-variant text-on-surface-variant hover:bg-surface-container-high transition-colors flex items-center gap-2 text-body-sm font-medium"
      >
        <span class="material-symbols-outlined text-[18px]">history</span>
        History
      </NuxtLink>
    </div>

    <section v-if="supportedLanguages" class="relative border border-outline-variant rounded-lg px-4 py-3 bg-surface-container flex flex-col gap-2">
      <div class="flex flex-wrap items-center gap-2">
        <span class="material-symbols-outlined text-[16px] text-primary">verified</span>
        <span class="text-body-sm text-on-surface-variant">Supported languages: </span>
        <!-- Gestalt similarity: every language uses the identical pill style so the
             row reads as one category at a glance, distinct from the differently-styled
             "+more"/"Show details" affordances next to it. -->
        <span
          v-for="lang in visibleLanguages"
          :key="lang.key"
          class="px-2 py-1 rounded-full bg-surface-container-high text-on-surface text-[11px] font-medium"
        >{{ lang.label }}</span>
        <button
          v-if="overflowLanguages.length"
          type="button"
          class="px-2 py-1 min-h-[26px] rounded-full bg-primary-container text-on-primary-container text-[11px] font-medium hover:bg-primary/20 transition-colors"
          :aria-expanded="languagesMenuOpen"
          @click="languagesMenuOpen = !languagesMenuOpen"
        >
          +{{ overflowLanguages.length }} more
        </button>
        <button
          type="button"
          class="ml-auto text-primary text-[11px] font-medium underline underline-offset-2 min-h-[26px] px-1"
          @click="showManifestDetails = !showManifestDetails"
        >
          {{ showManifestDetails ? "Hide details" : "Show details" }}
        </button>
      </div>

      <!-- Extended dropdown for the overflowed languages. Anchored directly under the
           pill row it expands (Gestalt proximity) and closes itself on selection/outside
           interaction being unnecessary here since this is display-only, not a picker -
           Hick's Law: it exists precisely so the always-visible row doesn't force a user
           to scan all 8 languages just to confirm the two or three they care about. -->
      <div
        v-if="languagesMenuOpen"
        class="absolute z-10 top-full left-4 mt-1 w-64 border border-outline-variant rounded-lg bg-surface-container-high shadow-lg p-3"
      >
        <p class="text-[11px] font-medium text-on-surface-variant uppercase tracking-wider mb-2">All supported languages</p>
        <div class="flex flex-wrap gap-1.5">
          <span
            v-for="lang in overflowLanguages"
            :key="lang.key"
            class="px-2 py-1 rounded-full bg-surface-container text-on-surface text-[11px] font-medium"
          >{{ lang.label }}</span>
        </div>
      </div>

      <div v-if="showManifestDetails" class="text-body-sm text-on-surface-variant pl-6 space-y-1">
        <p>
          Full static analysis + dependency CVE checks apply to every language above. Dependency manifests are recognized by
          filename or content, so pasting the manifest text is enough even without renaming the source:
        </p>
        <ul class="list-disc ml-4">
          <li v-for="m in supportedLanguages.dependencyManifests" :key="m.ecosystem">
            <span class="font-code-sm text-code-sm text-on-surface">{{ m.filename }}</span> — {{ m.label }} ({{ m.ecosystem }} ecosystem)
          </li>
        </ul>
        <p>Dynamic (run-and-observe) execution currently supports: {{ supportedLanguages.dynamicExecutionLanguages.join(", ") }}.</p>
      </div>
    </section>

    <section class="h-auto py-3 border border-outline-variant rounded-lg flex flex-wrap items-center px-4 gap-3 bg-surface-container">
      <span class="font-label-caps text-label-caps text-on-surface-variant uppercase tracking-wider">Input Mode:</span>
      <button
        v-for="mode in (['paste', 'file', 'zip', 'url'] as const)"
        :key="mode"
        class="px-3 py-1.5 rounded text-body-sm font-medium flex items-center gap-2 transition-colors"
        :class="inputMode === mode ? 'bg-primary-container text-white' : 'border border-outline-variant text-on-surface-variant hover:bg-surface-container-high'"
        @click="setMode(mode)"
      >
        <span class="material-symbols-outlined text-[18px]">
          {{ { paste: "edit_note", file: "upload_file", zip: "folder_zip", url: "link" }[mode] }}
        </span>
        {{ { paste: "Paste Code", file: "Upload Files", zip: "Upload ZIP", url: "From URL" }[mode] }}
      </button>
      <span class="ml-auto text-body-sm text-on-surface-variant italic">Pairwise Comparison Mode Active</span>
    </section>

    <section v-if="inputMode === 'file'" class="flex gap-4">
      <label class="flex-1 border border-dashed border-outline-variant rounded-lg p-3 text-body-sm text-on-surface-variant text-center cursor-pointer hover:bg-surface-container-high transition-colors">
        Upload file for Source A
        <input type="file" class="hidden" @change="onUploadFile('A', $event)">
      </label>
      <label class="flex-1 border border-dashed border-outline-variant rounded-lg p-3 text-body-sm text-on-surface-variant text-center cursor-pointer hover:bg-surface-container-high transition-colors">
        Upload file for Source B
        <input type="file" class="hidden" @change="onUploadFile('B', $event)">
      </label>
    </section>

    <section v-else-if="inputMode === 'zip'" class="flex gap-4">
      <label class="flex-1 border border-dashed border-outline-variant rounded-lg p-3 text-body-sm text-on-surface-variant text-center cursor-pointer hover:bg-surface-container-high transition-colors">
        Upload a ZIP with up to 2 files (first → Source A, second → Source B)
        <input type="file" accept=".zip" class="hidden" @change="onUploadZip">
      </label>
    </section>

    <section v-else-if="inputMode === 'url'" class="flex gap-4">
      <div class="flex-1 flex gap-2">
        <input v-model="urlA" type="url" placeholder="Raw file URL for Source A" class="flex-1 bg-surface border border-outline-variant rounded px-3 py-2 text-body-sm input-field outline-none text-on-surface">
        <button :disabled="fetchingUrl.A" class="bg-primary text-on-primary px-4 py-2 rounded text-body-sm font-medium disabled:opacity-60" @click="fetchFromUrl('A')">
          {{ fetchingUrl.A ? "Fetching…" : "Fetch" }}
        </button>
      </div>
      <div class="flex-1 flex gap-2">
        <input v-model="urlB" type="url" placeholder="Raw file URL for Source B" class="flex-1 bg-surface border border-outline-variant rounded px-3 py-2 text-body-sm input-field outline-none text-on-surface">
        <button :disabled="fetchingUrl.B" class="bg-primary text-on-primary px-4 py-2 rounded text-body-sm font-medium disabled:opacity-60" @click="fetchFromUrl('B')">
          {{ fetchingUrl.B ? "Fetching…" : "Fetch" }}
        </button>
      </div>
    </section>
    <section v-if="urlError.A || urlError.B" class="flex gap-4">
      <ErrorTerminal v-if="urlError.A" class="flex-1" :message="urlError.A" />
      <ErrorTerminal v-if="urlError.B" class="flex-1" :message="urlError.B" />
    </section>

    <section class="flex gap-4 flex-1">
      <div class="flex-1 flex flex-col gap-2 min-w-0">
        <div v-if="editorHasConflict.A || canUndo.A || canRedo.A" class="flex items-center gap-2 px-3 py-2 rounded-lg bg-surface-container border border-outline-variant text-body-sm">
          <span class="material-symbols-outlined text-[16px] text-secondary">merge</span>
          <span class="text-on-surface-variant">{{ editorHasConflict.A ? "Unresolved refactor suggestion in Source A" : "Refactor resolved in Source A" }}</span>
          <div class="ml-auto flex items-center gap-1.5">
            <button title="Undo" :disabled="!canUndo.A" class="p-1.5 rounded border border-outline-variant text-on-surface-variant hover:bg-surface-container-high disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center" @click="undoEdit('A')">
              <span class="material-symbols-outlined text-[16px]">undo</span>
            </button>
            <button title="Redo" :disabled="!canRedo.A" class="p-1.5 rounded border border-outline-variant text-on-surface-variant hover:bg-surface-container-high disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center" @click="redoEdit('A')">
              <span class="material-symbols-outlined text-[16px]">redo</span>
            </button>
            <button v-if="editorHasConflict.A" class="px-2.5 py-1 rounded bg-primary text-on-primary text-label-caps font-label-caps hover:bg-primary-container transition-colors" @click="resolveEditorConflict('A', 'refactored')">
              Accept Refactor
            </button>
            <button v-if="editorHasConflict.A" class="px-2.5 py-1 rounded border border-outline-variant text-on-surface hover:bg-surface-container-high transition-colors text-label-caps font-label-caps" @click="resolveEditorConflict('A', 'original')">
              Keep Original
            </button>
          </div>
        </div>
        <CodeEditorPanel
          label="Source A"
          :code="sourceA.code"
          :filename="sourceA.filename"
          :manual-language="sourceA.manualLanguage"
          :language-options="supportedLanguages?.staticAnalysisLanguages ?? []"
          @update:code="sourceA.code = $event"
          @update:filename="sourceA.filename = $event"
          @update:manual-language="sourceA.manualLanguage = $event"
          @language-detected="onLanguageDetected('A', $event)"
        />
      </div>
      <div class="flex-1 flex flex-col gap-2 min-w-0">
        <div v-if="editorHasConflict.B || canUndo.B || canRedo.B" class="flex items-center gap-2 px-3 py-2 rounded-lg bg-surface-container border border-outline-variant text-body-sm">
          <span class="material-symbols-outlined text-[16px] text-secondary">merge</span>
          <span class="text-on-surface-variant">{{ editorHasConflict.B ? "Unresolved refactor suggestion in Source B" : "Refactor resolved in Source B" }}</span>
          <div class="ml-auto flex items-center gap-1.5">
            <button title="Undo" :disabled="!canUndo.B" class="p-1.5 rounded border border-outline-variant text-on-surface-variant hover:bg-surface-container-high disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center" @click="undoEdit('B')">
              <span class="material-symbols-outlined text-[16px]">undo</span>
            </button>
            <button title="Redo" :disabled="!canRedo.B" class="p-1.5 rounded border border-outline-variant text-on-surface-variant hover:bg-surface-container-high disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center" @click="redoEdit('B')">
              <span class="material-symbols-outlined text-[16px]">redo</span>
            </button>
            <button v-if="editorHasConflict.B" class="px-2.5 py-1 rounded bg-primary text-on-primary text-label-caps font-label-caps hover:bg-primary-container transition-colors" @click="resolveEditorConflict('B', 'refactored')">
              Accept Refactor
            </button>
            <button v-if="editorHasConflict.B" class="px-2.5 py-1 rounded border border-outline-variant text-on-surface hover:bg-surface-container-high transition-colors text-label-caps font-label-caps" @click="resolveEditorConflict('B', 'original')">
              Keep Original
            </button>
          </div>
        </div>
        <CodeEditorPanel
          label="Source B"
          :code="sourceB.code"
          :filename="sourceB.filename"
          :manual-language="sourceB.manualLanguage"
          :language-options="supportedLanguages?.staticAnalysisLanguages ?? []"
          @update:code="sourceB.code = $event"
          @update:filename="sourceB.filename = $event"
          @update:manual-language="sourceB.manualLanguage = $event"
          @language-detected="onLanguageDetected('B', $event)"
        />
      </div>
    </section>

    <section
      class="fixed bottom-0 left-64 z-20 px-margin py-4 flex flex-wrap items-center gap-4 bg-surface-container border-t border-outline-variant shadow-[0_-4px_12px_rgba(0,0,0,0.08)]"
      :class="isResizingDrawer ? '' : 'transition-[right] duration-300'"
      :style="{ right: drawerOpen && hasDrawerContent ? `${drawerWidth}px` : '0px' }"
    >
      <button
        :disabled="!anyLoaded || runningStatic"
        class="bg-primary text-on-primary px-6 py-2.5 rounded-lg flex items-center gap-2 font-bold hover:shadow-lg transition-all active:scale-[0.98] disabled:opacity-50"
        @click="runStaticAnalysis"
      >
        <span class="material-symbols-outlined">analytics</span>
        {{ runningStatic ? "Analyzing…" : "Run Static Analysis" }}
      </button>
      <button
        :disabled="!anyLoaded || runningDynamic"
        class="bg-secondary text-on-secondary px-6 py-2.5 rounded-lg flex items-center gap-2 font-bold hover:shadow-lg transition-all active:scale-[0.98] disabled:opacity-50"
        @click="runDynamicAnalysis"
      >
        <span class="material-symbols-outlined">query_stats</span>
        {{ runningDynamic ? "Running…" : "Run Dynamic Analysis" }}
      </button>
      <div class="flex items-center gap-2 border border-outline-variant rounded-lg px-2 py-1">
        <select v-model="refactorSide" class="bg-transparent text-on-surface text-body-sm outline-none">
          <option value="A">Source A</option>
          <option value="B">Source B</option>
        </select>
        <button
          :disabled="!anyLoaded || runningRefactor"
          class="bg-tertiary text-on-tertiary px-4 py-2 rounded-lg flex items-center gap-2 font-bold hover:shadow-lg transition-all active:scale-[0.98] disabled:opacity-50"
          @click="runRefactor"
        >
          <span class="material-symbols-outlined">auto_fix_high</span>
          {{ runningRefactor ? "Generating…" : "Generate Refactor" }}
        </button>
      </div>
      <button
        :disabled="!bothLoaded || runningCompare"
        class="ml-auto bg-surface-container-highest border border-outline-variant text-on-surface px-6 py-2.5 rounded-lg flex items-center gap-2 font-bold hover:bg-surface-container-high transition-all active:scale-[0.98] disabled:opacity-50"
        @click="runCompare"
      >
        <span class="material-symbols-outlined">compare_arrows</span>
        {{ runningCompare ? "Comparing…" : "Compare Sources" }}
      </button>
      <button
        v-if="hasDrawerContent && !drawerOpen"
        class="p-2.5 rounded-lg border border-outline-variant text-on-surface-variant hover:bg-surface-container-high transition-colors flex items-center"
        title="Reopen results drawer"
        @click="drawerOpen = true"
      >
        <span class="material-symbols-outlined">dock_to_left</span>
      </button>
    </section>

    <ErrorTerminal v-if="actionError" :message="actionError" />

    <section v-if="staticResults.A || staticResults.B" class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div v-for="side in (['A', 'B'] as const)" :key="side">
        <div v-if="staticResults[side]" class="bg-surface-container border border-outline-variant rounded-lg overflow-hidden flex flex-col">
          <div class="px-4 py-2 bg-surface-container-highest border-b border-outline-variant flex items-center justify-between gap-3 shrink-0">
            <span class="font-headline-md text-headline-md text-on-surface">Static Analysis — Source {{ side }}</span>
            <div class="flex items-center gap-2">
              <span class="text-label-caps font-label-caps text-on-surface-variant uppercase">ECQS</span>
              <span class="font-code-md text-code-md font-bold" :class="interpretationColor(staticResults[side]!.ecqs.interpretation)">
                {{ staticResults[side]!.ecqs.score.toFixed(1) }}
              </span>
              <span class="text-label-caps font-label-caps uppercase" :class="interpretationColor(staticResults[side]!.ecqs.interpretation)">
                {{ staticResults[side]!.ecqs.interpretation }}
              </span>
              <button
                class="p-1.5 rounded border border-outline-variant text-on-surface-variant hover:bg-surface-container-high transition-colors flex items-center"
                title="Full-screen view"
                @click="openMaximized('static', side)"
              >
                <span class="material-symbols-outlined text-[16px]">open_in_full</span>
              </button>
              <button
                :disabled="exportingPdf[side]"
                class="text-body-sm px-2.5 py-1 rounded bg-primary text-on-primary hover:bg-primary-container transition-colors flex items-center gap-1 disabled:opacity-60"
                @click="exportStaticAnalysisPdf(side)"
              >
                <span class="material-symbols-outlined text-[16px]">picture_as_pdf</span>
                {{ exportingPdf[side] ? "Exporting…" : "Export PDF" }}
              </button>
            </div>
          </div>

          <div :ref="(el) => setReportRef(side, el as Element | null)" class="max-h-[28rem] overflow-y-auto bg-surface-container">
            <StaticAnalysisReport :result="staticResults[side]!" :section-open="sectionOpen[side]" @toggle-section="toggleSection(side, $event)" />
          </div>
        </div>
      </div>
    </section>

    <Teleport to="body">
      <div v-for="side in (['A', 'B'] as const)" :key="`static-modal-${side}`">
        <div v-if="maximized.static[side] && staticResults[side]" class="fixed inset-0 z-[100] bg-black/60 flex items-center justify-center p-6">
          <div class="bg-surface-container border border-outline-variant rounded-lg w-full h-full max-w-5xl flex flex-col overflow-hidden">
            <div class="px-4 py-2 bg-surface-container-highest border-b border-outline-variant flex items-center justify-between gap-3 shrink-0">
              <span class="font-headline-md text-headline-md text-on-surface">Static Analysis — Source {{ side }}</span>
              <div class="flex items-center gap-2">
                <span class="text-label-caps font-label-caps text-on-surface-variant uppercase">ECQS</span>
                <span class="font-code-md text-code-md font-bold" :class="interpretationColor(staticResults[side]!.ecqs.interpretation)">
                  {{ staticResults[side]!.ecqs.score.toFixed(1) }}
                </span>
                <span class="text-label-caps font-label-caps uppercase" :class="interpretationColor(staticResults[side]!.ecqs.interpretation)">
                  {{ staticResults[side]!.ecqs.interpretation }}
                </span>
                <button class="p-1.5 rounded border border-outline-variant text-on-surface-variant hover:bg-surface-container-high transition-colors flex items-center" title="Close" @click="closeMaximized('static', side)">
                  <span class="material-symbols-outlined text-[18px]">close</span>
                </button>
              </div>
            </div>
            <div class="flex-1 overflow-y-auto bg-surface-container">
              <StaticAnalysisReport :result="staticResults[side]!" :section-open="sectionOpen[side]" @toggle-section="toggleSection(side, $event)" />
            </div>
          </div>
        </div>
      </div>
    </Teleport>

    <section v-if="dynamicResults.A || dynamicResults.B" class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div v-for="side in (['A', 'B'] as const)" :key="side">
        <div v-if="dynamicResults[side]" class="bg-surface-container border border-outline-variant rounded-lg overflow-hidden">
          <div class="px-4 py-2 bg-surface-container-highest border-b border-outline-variant flex items-center justify-between gap-3">
            <span class="font-headline-md text-headline-md text-on-surface">Dynamic Analysis — Source {{ side }}</span>
            <div class="flex items-center gap-2">
              <span v-if="dynamicResults[side]!.supported" class="text-code-xs font-code-xs text-on-surface-variant">
                exit {{ dynamicResults[side]!.exitCode }} · {{ dynamicResults[side]!.durationMs }}ms
              </span>
              <button
                class="p-1.5 rounded border border-outline-variant text-on-surface-variant hover:bg-surface-container-high transition-colors flex items-center"
                title="Full-screen view"
                @click="openMaximized('dynamic', side)"
              >
                <span class="material-symbols-outlined text-[16px]">open_in_full</span>
              </button>
            </div>
          </div>
          <div v-if="!dynamicResults[side]!.supported" class="p-4 text-body-sm text-on-surface-variant">
            Dynamic execution supports: {{ dynamicResults[side]!.supportedLanguages.join(", ") }}.
          </div>
          <div v-else class="p-4">
            <ErrorTerminal :message="dynamicResults[side]!.output" label="Output" />
          </div>
        </div>
      </div>
    </section>

    <Teleport to="body">
      <div v-for="side in (['A', 'B'] as const)" :key="`dynamic-modal-${side}`">
        <div v-if="maximized.dynamic[side] && dynamicResults[side]" class="fixed inset-0 z-[100] bg-black/60 flex items-center justify-center p-6">
          <div class="bg-surface-container border border-outline-variant rounded-lg w-full h-full max-w-5xl flex flex-col overflow-hidden">
            <div class="px-4 py-2 bg-surface-container-highest border-b border-outline-variant flex items-center justify-between gap-3 shrink-0">
              <span class="font-headline-md text-headline-md text-on-surface">Dynamic Analysis — Source {{ side }}</span>
              <div class="flex items-center gap-2">
                <span v-if="dynamicResults[side]!.supported" class="text-code-xs font-code-xs text-on-surface-variant">
                  exit {{ dynamicResults[side]!.exitCode }} · {{ dynamicResults[side]!.durationMs }}ms
                </span>
                <button class="p-1.5 rounded border border-outline-variant text-on-surface-variant hover:bg-surface-container-high transition-colors flex items-center" title="Close" @click="closeMaximized('dynamic', side)">
                  <span class="material-symbols-outlined text-[18px]">close</span>
                </button>
              </div>
            </div>
            <div v-if="!dynamicResults[side]!.supported" class="p-4 text-body-sm text-on-surface-variant">
              Dynamic execution supports: {{ dynamicResults[side]!.supportedLanguages.join(", ") }}.
            </div>
            <div v-else class="flex-1 p-4 min-h-0">
              <ErrorTerminal
                :message="dynamicResults[side]!.output"
                label="Output"
                class="h-full flex flex-col"
                pre-class="flex-1 overflow-auto"
              />
            </div>
          </div>
        </div>
      </div>
    </Teleport>

    <Teleport to="body">
      <div
        v-if="hasDrawerContent"
        class="fixed top-16 right-0 bottom-0 z-30 bg-surface-container-lowest border-l border-outline-variant shadow-2xl flex flex-col"
        :class="[drawerOpen ? 'translate-x-0' : 'translate-x-full', isResizingDrawer ? '' : 'transition-transform duration-300']"
        :style="{ width: `${drawerWidth}px`, maxWidth: '100vw' }"
      >
        <!-- Vertical resize handle: a thin draggable bar on the drawer's left
             edge (Fitts's Law: widened invisible hit target via the negative
             inset, not just the 4px visible bar) that recomputes drawerWidth
             on drag, same "col-resize" affordance as a code editor's split-pane
             gutter (Jakob's Law). -->
        <div
          class="absolute left-0 top-0 bottom-0 w-1.5 -translate-x-1/2 cursor-col-resize z-10 group"
          title="Drag to resize"
          @mousedown="startDrawerResize"
        >
          <div class="absolute inset-y-0 left-1/2 -translate-x-1/2 w-1 rounded-full bg-outline-variant group-hover:bg-primary transition-colors" :class="isResizingDrawer ? 'bg-primary' : ''" />
        </div>
        <div class="px-4 py-3 border-b border-outline-variant bg-surface-container flex items-center justify-between shrink-0">
          <span class="font-headline-md text-headline-md text-on-surface">Comparison &amp; Refactor</span>
          <button class="p-1.5 rounded border border-outline-variant text-on-surface-variant hover:bg-surface-container-high transition-colors flex items-center" title="Close" @click="drawerOpen = false">
            <span class="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>
        <div class="flex-1 overflow-y-auto p-4 flex flex-col gap-4">
          <section v-if="compareResult" ref="compareSectionRef" class="bg-surface-container border border-outline-variant rounded-lg p-4">
            <div class="flex items-center justify-between gap-3 mb-2">
              <span class="bg-primary text-on-primary text-label-caps font-label-caps px-3 py-1 rounded-full uppercase tracking-wider">
                Winner: {{ compareResult.winner === "tie" ? "Tie" : `Source ${compareResult.winner}` }}
              </span>
              <button
                :disabled="exportingComparePdf"
                class="text-body-sm px-2.5 py-1 rounded bg-primary text-on-primary hover:bg-primary-container transition-colors flex items-center gap-1 disabled:opacity-60"
                @click="exportComparePdf"
              >
                <span class="material-symbols-outlined text-[16px]">picture_as_pdf</span>
                {{ exportingComparePdf ? "Exporting…" : "Export PDF" }}
              </button>
            </div>
            <p class="text-body-md text-on-surface mb-3">{{ compareResult.summary }}</p>
            <ul class="space-y-1 mb-4">
              <li v-for="(d, i) in compareResult.differences" :key="i" class="text-body-sm text-on-surface-variant flex gap-2">
                <span class="material-symbols-outlined text-[16px] text-primary">arrow_right</span>{{ d }}
              </li>
            </ul>

            <div class="border-t border-outline-variant pt-3">
              <h4 class="text-label-caps font-label-caps text-secondary uppercase tracking-wider mb-2">
                Refactor Quality Score
                <span class="block text-[11px] font-body-sm text-on-surface-variant normal-case font-normal mt-0.5">
                  Derived from each side's ECQS score — the more refactoring a side needs, the lower its relative quality here.
                </span>
              </h4>
              <div class="grid grid-cols-2 gap-3">
                <div v-for="side in (['A', 'B'] as const)" :key="side" class="bg-surface-container-low rounded-lg p-3">
                  <div class="flex items-center justify-between mb-1">
                    <span class="text-label-caps font-label-caps text-on-surface-variant uppercase">Source {{ side }}</span>
                    <NuxtLink
                      v-if="compareResult.staticRunId[side]"
                      :to="`/workspace/history/${compareResult.staticRunId[side]}`"
                      class="text-[11px] text-primary hover:underline flex items-center gap-0.5"
                    >
                      Full report<span class="material-symbols-outlined text-[13px]">open_in_new</span>
                    </NuxtLink>
                  </div>
                  <div class="flex items-baseline gap-2">
                    <span class="font-headline-md text-headline-md font-bold" :class="interpretationColor(compareResult.refactorQuality[side].interpretation)">
                      {{ compareResult.refactorQuality[side].score.toFixed(1) }}
                    </span>
                    <span class="text-label-caps font-label-caps uppercase" :class="interpretationColor(compareResult.refactorQuality[side].interpretation)">
                      {{ compareResult.refactorQuality[side].interpretation }}
                    </span>
                  </div>
                  <button
                    class="text-[11px] text-secondary hover:underline mt-1 flex items-center gap-0.5"
                    @click="showRefactorBreakdown[side] = !showRefactorBreakdown[side]"
                  >
                    {{ showRefactorBreakdown[side] ? "Hide" : "Show" }} breakdown
                    <span class="material-symbols-outlined text-[13px]">{{ showRefactorBreakdown[side] ? "expand_less" : "expand_more" }}</span>
                  </button>
                  <table v-if="showRefactorBreakdown[side]" class="w-full mt-2 text-left">
                    <tbody class="divide-y divide-outline-variant">
                      <tr v-for="c in COMPONENT_ROWS" :key="c.key">
                        <td class="py-1 text-[11px] text-on-surface-variant">{{ c.label }}</td>
                        <td class="py-1 text-[11px] font-code-sm font-semibold text-on-surface text-right">
                          {{ (compareResult.refactorQuality[side].breakdown[c.key]?.value ?? 0).toFixed(1) }}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </section>

          <section v-if="refactorResult" ref="refactorSectionRef" class="bg-surface-container border border-outline-variant rounded-lg overflow-hidden">
            <div class="px-4 py-3 border-b border-outline-variant bg-surface-container-highest flex flex-col gap-2">
              <div class="flex items-center justify-end gap-2">
                <button
                  class="text-body-sm px-2.5 py-1 rounded border border-outline-variant text-on-surface hover:bg-surface-container-high transition-colors flex items-center gap-1"
                  title="Expand for a full-screen, side-by-side view"
                  @click="refactorFullscreen = true"
                >
                  <span class="material-symbols-outlined text-[16px]">open_in_full</span>
                  Expand
                </button>
                <button
                  class="text-body-sm px-2.5 py-1 rounded border border-outline-variant text-on-surface hover:bg-surface-container-high transition-colors flex items-center gap-1"
                  title="Insert this suggestion into Source's editor as a merge conflict to review and accept/reject"
                  @click="applyRefactorToEditor"
                >
                  <span class="material-symbols-outlined text-[16px]">merge</span>
                  Resolve in Editor
                </button>
                <button
                  :disabled="exportingRefactorPdf"
                  class="text-body-sm px-2.5 py-1 rounded bg-primary text-on-primary hover:bg-primary-container transition-colors flex items-center gap-1 disabled:opacity-60"
                  @click="exportRefactorPdf"
                >
                  <span class="material-symbols-outlined text-[16px]">picture_as_pdf</span>
                  {{ exportingRefactorPdf ? "Exporting…" : "Export PDF" }}
                </button>
              </div>
              <div>
                <h3 class="font-headline-md text-headline-md text-on-surface">{{ refactorResult.issue }}</h3>
                <p class="text-body-sm text-on-surface-variant mt-1">{{ refactorResult.explanation }}</p>
              </div>
            </div>
            <div class="flex flex-col divide-y divide-outline-variant">
              <div class="p-3 min-w-0">
                <CodeTerminal :code="refactorResult.before" label="Before" label-class="text-error" max-height-class="max-h-72" />
              </div>
              <div class="p-3 min-w-0">
                <CodeTerminal :code="refactorResult.after" label="After" label-class="text-primary" max-height-class="max-h-72" />
              </div>
            </div>
          </section>
        </div>
      </div>
    </Teleport>

    <Teleport to="body">
      <div
        v-if="refactorFullscreen && refactorResult"
        class="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-6"
        @click.self="refactorFullscreen = false"
      >
        <div class="bg-surface-container-lowest rounded-lg shadow-2xl w-full max-w-6xl max-h-[90vh] flex flex-col overflow-hidden">
          <div class="px-4 py-3 border-b border-outline-variant bg-surface-container-highest flex items-start justify-between gap-3 shrink-0">
            <div>
              <h3 class="font-headline-md text-headline-md text-on-surface">{{ refactorResult.issue }}</h3>
              <p class="text-body-sm text-on-surface-variant mt-1">{{ refactorResult.explanation }}</p>
            </div>
            <button
              class="p-1.5 rounded border border-outline-variant text-on-surface-variant hover:bg-surface-container-high transition-colors flex items-center shrink-0"
              title="Close"
              @click="refactorFullscreen = false"
            >
              <span class="material-symbols-outlined text-[18px]">close</span>
            </button>
          </div>
          <div class="flex-1 overflow-y-auto p-4 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div class="min-w-0">
              <CodeTerminal :code="refactorResult.before" label="Before" label-class="text-error" max-height-class="max-h-[75vh]" />
            </div>
            <div class="min-w-0">
              <CodeTerminal :code="refactorResult.after" label="After" label-class="text-primary" max-height-class="max-h-[75vh]" />
            </div>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>
