<script setup lang="ts">
import { SOURCE_FILE_ACCEPT, type UploadProgress } from "~/composables/useSourceUpload";
import { insertConflictMarkers, hasConflictMarkers, resolveConflictMarkers } from "~/utils/merge-markers";
import type { CompareResult, DynamicResult, RefactorResult, StaticResult, SupportedLanguagesInfo } from "~/types/workspace";
import type { InputMode, WorkspaceRunDTO } from "~/stores/workspace";
import type { SelectOption } from "~/types/ui";
import type { Trace } from "~/types/trace";
import type { EditorFinding } from "~/utils/editor/decorations";

definePageMeta({ middleware: "auth", layout: "app" });
useHead({ title: "Code Comparison Workspace | ECQS" });

const { request } = useApi();
const toast = useToast();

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

const route = useRoute();

// Report | Trace (traceability UI spec 2): the one new element. Both modes read the same run, so switching never re-runs
// the analysis; Trace replaces only the result bodies below.
const { mode: traceMode, set: setTraceMode, toggle: toggleTraceMode, restore: restoreTraceMode } = useTraceMode();
const switchSubject = computed(() => {
  const r = [staticResults.A, staticResults.B, dynamicResults.A, dynamicResults.B, refactorResult.value, compareResult.value].filter(Boolean);
  return { has: r.length > 0, trace: (r[0] as { trace?: Trace | null } | undefined)?.trace ?? null };
});
const drawerSubject = computed<{ trace?: Trace | null; runId?: string | null; traceMissing?: "legacy" } | null>(() => compareResult.value ?? refactorResult.value ?? null);
const anyRunning = computed(() => runningStatic.value || runningDynamic.value || runningCompare.value || runningRefactor.value);

// Reopens a saved run from History (?run=<id>): its source code goes back into
// the editors, pinned to the language it was analysed as, along with its result.
async function openSavedRun(id: string) {
  loadingRun.value = true;
  actionError.value = "";
  try {
    const run = await request<WorkspaceRunDTO>(`/workspace-history/${id}`);
    withoutInvalidation(() => workspace.loadRun(run));
    drawerOpen.value = Boolean(workspace.compareResult || workspace.refactorResult);
  } catch (err) {
    actionError.value = err instanceof Error ? err.message : "Could not load that history record";
  } finally {
    loadingRun.value = false;
    // Drop ?run so a refresh doesn't overwrite later edits with the saved run.
    await navigateTo({ path: route.path }, { replace: true });
  }
}

onMounted(async () => {
  withoutInvalidation(() => workspace.hydrate());
  restoreLayout();
  restoreTraceMode();
  loadWeightProfiles();
  const runId = route.query.run;
  if (typeof runId === "string" && runId) await openSavedRun(runId);

  try {
    supportedLanguages.value = await request<SupportedLanguagesInfo>("/workspace/supported-languages");
  } catch {
    // The workspace still works without it; just say why the language list is missing.
    toast.push("Couldn't load the supported-languages list. You can still analyse code.", { tone: "error" });
  }
});

const confirmingClear = ref(false);

function clearWorkspace() {
  confirmingClear.value = false;
  workspace.clearWorkspace();
  Object.assign(editHistory, { A: { past: [], future: [] }, B: { past: [], future: [] } });
  drawerOpen.value = false;
  actionError.value = "";
  toast.push("Workspace cleared", { tone: "success" });
}

// Editor layout: both editors share one height (so their line gutters stay
// aligned) and the left editor's share of the row width is adjustable. Dragged
// from the handles below/between the editors; remembered across sessions.
const LAYOUT_KEY = "ecqs.workspace.layout";
const EDITOR_HEIGHT = { min: 180, max: 1000, default: 420, step: 40 };
const SPLIT = { min: 25, max: 75, default: 50, step: 2 };

const editorHeight = ref(EDITOR_HEIGHT.default);
const splitPercent = ref(SPLIT.default);
const editorRow = ref<HTMLElement | null>(null);

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function restoreLayout() {
  try {
    const saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? "null") as { height?: number; split?: number } | null;
    if (typeof saved?.height === "number") editorHeight.value = clamp(saved.height, EDITOR_HEIGHT.min, EDITOR_HEIGHT.max);
    if (typeof saved?.split === "number") splitPercent.value = clamp(saved.split, SPLIT.min, SPLIT.max);
  } catch {
    // storage unavailable or corrupt - keep defaults
  }
}

function saveLayout() {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ height: editorHeight.value, split: splitPercent.value }));
  } catch {
    // storage unavailable - layout just won't be remembered
  }
}

let dragStartHeight = 0;
const heightDrag = useDragResize({
  axis: "y",
  onStart: () => (dragStartHeight = editorHeight.value),
  onDrag: (delta) => (editorHeight.value = clamp(dragStartHeight + delta, EDITOR_HEIGHT.min, EDITOR_HEIGHT.max)),
  onEnd: saveLayout,
});

let dragStartSplit = 0;
const splitDrag = useDragResize({
  axis: "x",
  onStart: () => (dragStartSplit = splitPercent.value),
  onDrag: (delta) => {
    const width = editorRow.value?.getBoundingClientRect().width ?? 0;
    if (width > 0) splitPercent.value = clamp(dragStartSplit + (delta / width) * 100, SPLIT.min, SPLIT.max);
  },
  onEnd: saveLayout,
});

// Keyboard access for the handles: arrows nudge, Home/double-click resets.
function onHeightKey(event: KeyboardEvent) {
  const step = event.shiftKey ? EDITOR_HEIGHT.step * 3 : EDITOR_HEIGHT.step;
  if (event.key === "ArrowDown") editorHeight.value = clamp(editorHeight.value + step, EDITOR_HEIGHT.min, EDITOR_HEIGHT.max);
  else if (event.key === "ArrowUp") editorHeight.value = clamp(editorHeight.value - step, EDITOR_HEIGHT.min, EDITOR_HEIGHT.max);
  else if (event.key === "Home") editorHeight.value = EDITOR_HEIGHT.default;
  else return;
  event.preventDefault();
  saveLayout();
}

function onSplitKey(event: KeyboardEvent) {
  const step = event.shiftKey ? SPLIT.step * 3 : SPLIT.step;
  if (event.key === "ArrowRight") splitPercent.value = clamp(splitPercent.value + step, SPLIT.min, SPLIT.max);
  else if (event.key === "ArrowLeft") splitPercent.value = clamp(splitPercent.value - step, SPLIT.min, SPLIT.max);
  else if (event.key === "Home") splitPercent.value = SPLIT.default;
  else return;
  event.preventDefault();
  saveLayout();
}

function resetLayout() {
  editorHeight.value = EDITOR_HEIGHT.default;
  splitPercent.value = SPLIT.default;
  saveLayout();
}

const TARGET_OPTIONS: SelectOption<"both" | "A" | "B">[] = [
  { value: "both", label: "Both sources" },
  { value: "A", label: "Source A" },
  { value: "B", label: "Source B" },
];
const SIDE_OPTIONS: SelectOption<"A" | "B">[] = [
  { value: "A", label: "Source A" },
  { value: "B", label: "Source B" },
];

// Sources, inputs and results live in the workspace store so they survive
// navigating away and back (and a page refresh). The nested objects are
// mutated in place everywhere below - never reassigned.
const workspace = useWorkspaceStore();
const { sourceA, sourceB, staticResults, dynamicResults } = workspace;
const { inputMode, urlA, urlB, refactorResult, compareResult, refactorSide } = storeToRefs(workspace);

const fetchingUrl = reactive({ A: false, B: false });
const urlError = reactive<{ A: string; B: string }>({ A: "", B: "" });

const runningStatic = ref(false);
const runningDynamic = ref(false);
const runningRefactor = ref(false);
const runningCompare = ref(false);
const actionError = ref("");
const loadingRun = ref(false);

// The error terminal sits below the editors, so a failure would otherwise go unnoticed.
watch(actionError, (message) => {
  if (message) toast.push(message.split("\n")[0] ?? message, { tone: "error", duration: 8000 });
});

// The action bar is fixed to the bottom on large screens and wraps to two rows once the Report|Trace switch is in it, so its
// height is measured instead of assumed. The page reserves exactly that much room under the last section, and the results
// scroll to the top of the view, not "nearest", which would leave them under the bar.
const actionBarEl = ref<HTMLElement | null>(null);
const actionBarHeight = ref(96);
let actionBarObserver: ResizeObserver | null = null;
// Watches the ref rather than reading it in onMounted: the bar may render after the page's first paint.
watch(
  actionBarEl,
  (el) => {
    actionBarObserver?.disconnect();
    if (!el || typeof ResizeObserver === "undefined") return;
    actionBarHeight.value = el.offsetHeight;
    actionBarObserver = new ResizeObserver(() => {
      actionBarHeight.value = el.offsetHeight;
    });
    actionBarObserver.observe(el);
  },
  { flush: "post" },
);
onBeforeUnmount(() => actionBarObserver?.disconnect());

function scrollToResults(id: string) {
  nextTick(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }));
}
// Which of the refactor suggestions the slider is showing.
const refactorIndex = ref(0);

// Weight profile used to score runs. null = whatever profile is marked default
// in Weight Profiles; picking one here overrides it for the workspace only.
interface WeightProfileOption {
  id: string;
  name: string;
  isDefault: boolean;
}
const weightProfiles = ref<WeightProfileOption[]>([]);
const defaultProfileName = computed(() => weightProfiles.value.find((p) => p.isDefault)?.name ?? "default");
const profileOptions = computed(() => [
  { value: null as string | null, label: `Default (${defaultProfileName.value})`, hint: "Whatever is set as default in Weight Profiles" },
  ...weightProfiles.value.filter((p) => !p.isDefault).map((p) => ({ value: p.id as string | null, label: p.name })),
]);

async function loadWeightProfiles() {
  try {
    weightProfiles.value = await request<WeightProfileOption[]>("/weight-profiles");
    // A remembered selection may point at a profile that has since been deleted.
    if (workspace.weightProfileId && !weightProfiles.value.some((p) => p.id === workspace.weightProfileId)) {
      workspace.weightProfileId = null;
    }
  } catch {
    toast.push("Couldn't load your weight profiles. Scoring will use the default profile.", { tone: "error" });
  }
}

// Re-score any static results already on screen with the newly chosen profile.
// (A finished comparison isn't re-run - it needs a new AI call - so it keeps
// the profile it was scored with until Compare Sources is run again.)
watch(
  () => workspace.weightProfileId,
  () => {
    const sides = ALL_SIDES.filter((s) => staticResults[s]);
    if (sides.length) runStaticAnalysis(sides);
  }
);

// Static-analysis results drawn inline in each editor: ESLint findings, OWASP
// pattern hits and detected secrets all carry a line number.
function editorFindings(side: "A" | "B"): EditorFinding[] {
  const result = staticResults[side];
  if (!result) return [];
  return [
    ...result.findings.map((f) => ({ line: f.line, column: f.column, severity: f.severity, message: f.ruleId ? `${f.message} (${f.ruleId})` : f.message, source: "ESLint" })),
    ...result.security.owaspFindings.map((f) => ({ line: f.line, severity: "warning" as const, message: `${f.owaspCategory} (${f.cweId}): ${f.remediationHint}`, source: "OWASP" })),
    ...result.security.secrets.map((f) => ({ line: f.line, severity: "error" as const, message: `Possible hard-coded secret: ${f.kind}`, source: "Secrets" })),
    ...(result.security.apiHazards ?? []).map((f) => ({
      line: f.line,
      column: f.column,
      severity: f.severity === "critical" || f.severity === "high" ? ("error" as const) : ("warning" as const),
      message: `${f.title} (${f.cweId}): ${f.remediation}${f.replacement ? ` Use ${f.replacement}.` : ""}`,
      source: "API",
    })),
  ];
}
const findingsA = computed(() => editorFindings("A"));
const findingsB = computed(() => editorFindings("B"));

const bothLoaded = computed(() => hasCode("A") && hasCode("B"));
const anyLoaded = computed(() => hasCode("A") || hasCode("B"));

function setMode(mode: InputMode) {
  inputMode.value = mode;
}

// File and ZIP uploads go to S3 (see useSourceUpload); the API then reads the
// stored object back, so what lands in the editors is what S3 actually holds.
const { uploadAndInspect, readFromUpload } = useSourceUpload();
const uploadProgress = reactive<{ A: UploadProgress | null; B: UploadProgress | null; zip: UploadProgress | null }>({ A: null, B: null, zip: null });
const uploadError = reactive({ A: "", B: "", zip: "" });

const baseName = (path: string) => path.split("/").pop() || path;

async function uploadSourceFile(side: "A" | "B", file: File) {
  // A ZIP dropped on a file target is still handled as a ZIP.
  if (file.name.toLowerCase().endsWith(".zip")) return uploadZip(file);

  uploadError[side] = "";
  try {
    const { result } = await uploadAndInspect(file, (p) => (uploadProgress[side] = p));
    const loaded = result.files[0];
    if (loaded?.content === undefined) throw new Error("The uploaded file couldn't be read");
    replaceSource(side, baseName(loaded.path), loaded.content);
    toast.push(`Loaded ${file.name} into Source ${side}`, { tone: "success", duration: 3000 });
  } catch (err) {
    uploadError[side] = err instanceof Error ? err.message : "Upload failed";
  } finally {
    uploadProgress[side] = null;
  }
}

// ZIP archives with up to two source files load straight into A and B; with more,
// the user picks which files to open.
const zipPicker = reactive({ open: false, loading: false, key: "", name: "", files: [] as { path: string; size: number }[], skipped: [] as { path: string; reason: string }[], truncated: false });

async function loadZipChoice(key: string, choice: { A: string | null; B: string | null }) {
  const paths = [choice.A, choice.B].filter((p): p is string => p !== null);
  const files = await readFromUpload(key, paths);
  const byPath = new Map(files.map((f) => [f.path, f.content]));
  if (choice.A) replaceSource("A", baseName(choice.A), byPath.get(choice.A) ?? "");
  if (choice.B) replaceSource("B", baseName(choice.B), byPath.get(choice.B) ?? "");
}

async function uploadZip(file: File) {
  uploadError.zip = "";
  try {
    const { key, result } = await uploadAndInspect(file, (p) => (uploadProgress.zip = p));
    if (result.files.length === 0) {
      throw new Error(result.skipped.length ? `No supported source files in the ZIP (${result.skipped.length} skipped).` : "The ZIP contains no files.");
    }

    if (result.files.length <= 2) {
      await loadZipChoice(key, { A: result.files[0]?.path ?? null, B: result.files[1]?.path ?? null });
      toast.push(`Loaded ${result.files.length} file${result.files.length === 1 ? "" : "s"} from ${file.name}`, { tone: "success", duration: 3000 });
    } else {
      Object.assign(zipPicker, { key, name: file.name, files: result.files, skipped: result.skipped, truncated: result.truncated, open: true });
    }
  } catch (err) {
    uploadError.zip = err instanceof Error ? err.message : "Upload failed";
  } finally {
    uploadProgress.zip = null;
  }
}

async function confirmZipChoice(choice: { A: string | null; B: string | null }) {
  zipPicker.loading = true;
  try {
    await loadZipChoice(zipPicker.key, choice);
    zipPicker.open = false;
    toast.push(`Loaded files from ${zipPicker.name}`, { tone: "success", duration: 3000 });
  } catch (err) {
    uploadError.zip = err instanceof Error ? err.message : "Couldn't read the selected files";
    zipPicker.open = false;
  } finally {
    zipPicker.loading = false;
  }
}

async function fetchFromUrl(side: "A" | "B") {
  const url = (side === "A" ? urlA.value : urlB.value).trim();
  if (fetchingUrl[side]) return;
  if (!url) {
    urlError[side] = `Enter a URL for Source ${side} first.`;
    return;
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      urlError[side] = "Only http(s) URLs are allowed.";
      return;
    }
  } catch {
    urlError[side] = "That doesn't look like a valid URL. Include the full address, e.g. https://raw.githubusercontent.com/...";
    return;
  }
  urlError[side] = "";
  fetchingUrl[side] = true;
  try {
    const result = await request<{ filename: string; content: string }>("/workspace/fetch-source", {
      method: "POST",
      body: { url },
    });
    replaceSource(side, result.filename, result.content);
    toast.push(`Loaded ${result.filename} into Source ${side}`, { tone: "success", duration: 3000 });
  } catch (err) {
    urlError[side] = err instanceof Error ? err.message : "Failed to fetch source";
  } finally {
    fetchingUrl[side] = false;
  }
}

// CodeEditorPanel emits the language that should actually be sent to the
// backend - either its own auto-detection, or the side's manualLanguage
// override if one is set (see the `effectiveLanguage` computed there).
function onLanguageDetected(side: "A" | "B", language: string | null) {
  (side === "A" ? sourceA : sourceB).language = language;
}

// Replacing a side's code (upload, ZIP, URL) must not inherit the previous
// file's manual language pick - otherwise e.g. a JavaScript override chosen
// for the old Source B silently sends a Python file through the JS analyser.
function replaceSource(side: "A" | "B", filename: string, code: string) {
  const target = side === "A" ? sourceA : sourceB;
  target.filename = filename;
  target.code = code;
  target.manualLanguage = null;
  target.language = null;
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

type ResultKind = "static" | "dynamic" | "compare" | "refactor";

// Starting a different type of analysis clears every other type's result
// from view - the workspace only ever shows one train of thought at a time
// instead of accumulating stale cards from earlier runs.
// The latest sandbox probe per side, kept when the Dynamic result is cleared so the Static report's ISO panel can still show it. It
// is tied to the exact source it was measured on, so an edited source never shows a stale reading.
type Probe = NonNullable<DynamicResult["probe"]>;
const lastProbes = reactive<Record<"A" | "B", { probe: Probe; code: string } | null>>({ A: null, B: null });
const probeFor = (side: "A" | "B"): Probe | null => {
  const p = lastProbes[side];
  return p && p.code === (side === "A" ? sourceA : sourceB).code ? p.probe : null;
};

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

// ---- clear results when the code changes ---------------------------------------------------
// A result describes the exact code it was produced from. As soon as a side's code (or its pinned language)
// changes - typing, paste, upload, URL, ZIP, undo/redo - that side's results are cleared so a stale score is
// never shown next to new code. A comparison covers both sides, so it is cleared by a change to either.
// Opening a saved run, or restoring the session after a refresh, sets code and result together and must not
// clear itself.
let restoringState = false;
let refactorEditing = false;

function withoutInvalidation<T>(fn: () => T): T {
  restoringState = true;
  try {
    return fn();
  } finally {
    restoringState = false;
  }
}

// Edits made by the refactor workflow itself (inserting/resolving a conflict block, undo/redo) still change
// the code, so static/dynamic/comparison results go - but the suggestion being reviewed must stay.
function refactorEdit(fn: () => void) {
  refactorEditing = true;
  try {
    fn();
  } finally {
    refactorEditing = false;
  }
}

function invalidateSide(side: "A" | "B", keepRefactor: boolean) {
  staticResults[side] = null;
  dynamicResults[side] = null;
  maximized.static[side] = false;
  maximized.dynamic[side] = false;
  compareResult.value = null;
  if (!keepRefactor && refactorResult.value && refactorSide.value === side) {
    refactorResult.value = null;
    refactorIndex.value = 0;
  }
  actionError.value = "";
  if (!hasDrawerContent.value) drawerOpen.value = false;
}

// flush: "sync" so the old result is gone in the same tick as the edit, never one frame later.
for (const side of ["A", "B"] as const) {
  const source = side === "A" ? sourceA : sourceB;
  watch(() => source.code, () => !restoringState && invalidateSide(side, refactorEditing), { flush: "sync" });
  watch(() => source.manualLanguage, () => !restoringState && invalidateSide(side, false), { flush: "sync" });
}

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

function startDrawerResize(event: PointerEvent) {
  event.preventDefault();
  isResizingDrawer.value = true;

  function onMove(moveEvent: PointerEvent) {
    const proposed = window.innerWidth - moveEvent.clientX;
    drawerWidth.value = Math.min(DRAWER_MAX_WIDTH, Math.max(DRAWER_MIN_WIDTH, proposed));
  }
  function onUp() {
    isResizingDrawer.value = false;
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
  }
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
}

const COMPONENT_ROWS: { key: string; label: string }[] = [
  { key: "maintainability", label: "Maintainability" },
  { key: "architecturalIntegrity", label: "Architectural Integrity" },
  { key: "security", label: "Security" },
  { key: "testing", label: "Testing" },
  { key: "documentation", label: "Documentation" },
  { key: "performance", label: "Complexity" },
];
// Component scores for the radar overlay, one record per source.
const radarValues = computed(() => {
  const result = compareResult.value;
  const pick = (side: "A" | "B") => Object.fromEntries(COMPONENT_ROWS.map((c) => [c.key, result?.refactorQuality[side].breakdown[c.key]?.value ?? 0]));
  return { A: pick("A"), B: pick("B") };
});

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
  refactorEdit(() => (target.code = previous));
}

function redoEdit(side: "A" | "B") {
  const hist = editHistory[side];
  const next = hist.future.pop();
  if (next === undefined) return;
  const target = side === "A" ? sourceA : sourceB;
  hist.past.push(target.code);
  refactorEdit(() => (target.code = next));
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

  const suggestion = refactorResult.value.suggestions[refactorIndex.value];
  if (!suggestion) return;

  const merged = insertConflictMarkers(target.code, suggestion.before, suggestion.after);
  if (merged === null) {
    actionError.value = `Could not locate the exact snippet in Source ${side}'s current code — it may have changed since this refactor was generated.`;
    return;
  }
  actionError.value = "";
  refactorEdit(() => {
    recordHistory(side, target.code);
    target.code = merged;
  });
}

function resolveEditorConflict(side: "A" | "B", accept: "original" | "refactored") {
  const target = side === "A" ? sourceA : sourceB;
  refactorEdit(() => {
    recordHistory(side, target.code);
    target.code = resolveConflictMarkers(target.code, accept);
  });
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

const ALL_SIDES: ("A" | "B")[] = ["A", "B"];

// Runs one analysis kind for the given sides (both by default, or just one from
// a per-source Run button). Each side is independent: one failing doesn't hide
// the other's result, and each failure is reported against its own source.
async function runAnalysisFor(kind: "static" | "dynamic", sides: ("A" | "B")[]) {
  const label = kind === "static" ? "Static" : "Dynamic";
  actionError.value = "";
  // Other kinds are cleared wholesale. For this kind only the sides being run are cleared, so re-running one side
  // keeps the other side's result - but a failed re-run can never leave the previous run's panels on screen under
  // the new error.
  clearResultsExcept(kind);
  for (const side of sides) {
    if (kind === "static") staticResults[side] = null;
    else {
      dynamicResults[side] = null;
      lastProbes[side] = null;
    }
    maximized[kind][side] = false;
  }
  const running = kind === "static" ? runningStatic : runningDynamic;
  running.value = true;

  const errors: string[] = [];
  await Promise.all(
    sides.map(async (side) => {
      const source = side === "A" ? sourceA : sourceB;
      if (!source.code.trim()) {
        errors.push(`Source ${side} is empty.`);
        return;
      }
      // Never fall back to "plaintext": the backend would silently analyse the
      // code as a .txt file and return empty/wrong results.
      const language = source.manualLanguage ?? source.language;
      if (!language) {
        errors.push(`Couldn't detect Source ${side}'s language — pick one from its language dropdown.`);
        return;
      }
      try {
        if (kind === "static") {
          staticResults[side] = await request<StaticResult>("/workspace/static-analysis", {
            method: "POST",
            body: { code: source.code, language, filename: source.filename, weightProfileId: workspace.weightProfileId ?? undefined },
          });
        } else {
          const result = await request<DynamicResult>("/workspace/dynamic-analysis", {
            method: "POST",
            body: { code: source.code, language, filename: source.filename },
          });
          dynamicResults[side] = result;
          lastProbes[side] = result.probe ? { probe: result.probe, code: source.code } : null;
        }
      } catch (err) {
        errors.push(`${label} analysis failed for Source ${side}: ${err instanceof Error ? err.message : "unknown error"}`);
      }
    })
  );

  actionError.value = errors.join("\n");
  running.value = false;

  const succeeded = sides.filter((side) => (kind === "static" ? staticResults[side] : dynamicResults[side]));
  if (succeeded.length) {
    toast.push(`${label} analysis complete for Source ${succeeded.join(" & ")}`, { tone: "success", duration: 3000 });
    scrollToResults(`${kind}-results`);
  }
}

// Which source(s) the Static / Dynamic buttons run on, chosen with the dropdown
// beside each - same pattern as the Generate Refactor source picker.
type RunTarget = "both" | "A" | "B";
const staticTarget = ref<RunTarget>("both");
const dynamicTarget = ref<RunTarget>("both");
const targetSides = (target: RunTarget): ("A" | "B")[] => (target === "both" ? ALL_SIDES : [target]);
const MAX_SOURCE_CHARS = 200_000;
const overLimit = (side: "A" | "B") => (side === "A" ? sourceA : sourceB).code.length > MAX_SOURCE_CHARS;

// Languages the analysers can actually handle (the server's list), plus jsx/tsx which share their base extractors.
// Until the list has loaded nothing is flagged, so a slow response never disables the buttons.
const analysableLanguages = computed(() => {
  const keys = new Set(supportedLanguages.value?.staticAnalysisLanguages.map((l) => l.key) ?? []);
  if (keys.size) ["jsx", "tsx"].forEach((k) => keys.add(k));
  return keys;
});
// A dependency manifest (package.json, requirements.txt, ...) is analysed whatever its language is.
function isManifest(side: "A" | "B"): boolean {
  const source = side === "A" ? sourceA : sourceB;
  const name = baseName(source.filename).toLowerCase();
  const known = supportedLanguages.value?.dependencyManifests ?? [];
  if (known.some((m) => (m.filename.startsWith("*") ? name.endsWith(m.filename.slice(1).toLowerCase()) : name === m.filename.toLowerCase()))) return true;
  return /^\s*\{[\s\S]*"(?:dev|peer|optional)?[dD]ependencies"\s*:/.test(source.code);
}
// Non-null when the side's language can't be analysed: shown under the editor and used to disable the actions.
function unsupportedLanguage(side: "A" | "B"): string | null {
  const source = side === "A" ? sourceA : sourceB;
  const language = source.manualLanguage ?? source.language;
  if (!language || !source.code.trim() || analysableLanguages.value.size === 0) return null;
  if (analysableLanguages.value.has(language.toLowerCase()) || isManifest(side)) return null;
  return language;
}
const unsupportedMessage = (side: "A" | "B") => {
  const language = unsupportedLanguage(side);
  if (!language) return "";
  const supported = supportedLanguages.value?.staticAnalysisLanguages.map((l) => l.label.replace(/ \(.*\)$/, "")).join(", ") ?? "";
  return `${language} isn't supported for analysis yet, so Source ${side} can't be analysed. Supported languages: ${supported}. You can pick a different language from the language badge if it was detected wrongly.`;
};

// A side is runnable if it has code, fits the server's limit and is in a language we can analyse.
const hasCode = (side: "A" | "B") => (side === "A" ? sourceA : sourceB).code.trim().length > 0 && !overLimit(side) && !unsupportedLanguage(side);
const canRun = (target: RunTarget) => targetSides(target).some(hasCode);
const limitHint = (side: "A" | "B") => `Source ${side} is over the ${MAX_SOURCE_CHARS.toLocaleString()}-character limit - shorten it first`;

// Only sides that actually have code are sent: an empty source never produces a request.
const runStaticAnalysis = (sides: ("A" | "B")[] = ALL_SIDES) => runAnalysisFor("static", sides.filter(hasCode));
const runDynamicAnalysis = (sides: ("A" | "B")[] = ALL_SIDES) => runAnalysisFor("dynamic", sides.filter(hasCode));

// Why a button is disabled, so it never just looks broken.
function runHint(target: RunTarget): string {
  if (canRun(target)) return "";
  const tooLong = targetSides(target).find(overLimit);
  if (tooLong) return limitHint(tooLong);
  const unsupported = targetSides(target).find((s) => unsupportedLanguage(s));
  if (unsupported) return unsupportedMessage(unsupported);
  return target === "both" ? "Add code to Source A or B first" : `Source ${target} is empty - add code first`;
}
const refactorHint = computed(() =>
  hasCode(refactorSide.value)
    ? ""
    : overLimit(refactorSide.value)
      ? limitHint(refactorSide.value)
      : unsupportedLanguage(refactorSide.value)
        ? unsupportedMessage(refactorSide.value)
        : `Source ${refactorSide.value} is empty - add code first`
);
const compareHint = computed(() => {
  if (bothLoaded.value) return "";
  const tooLong = ALL_SIDES.find(overLimit);
  if (tooLong) return limitHint(tooLong);
  const unsupported = ALL_SIDES.find((s) => unsupportedLanguage(s));
  if (unsupported) return unsupportedMessage(unsupported);
  if (!anyLoaded.value) return "Add code to both sources to compare";
  return `Source ${hasCode("A") ? "B" : "A"} is empty - add code to compare`;
});

async function runRefactor() {
  const side = refactorSide.value;
  const source = side === "A" ? sourceA : sourceB;
  if (!source.code.trim()) return;
  actionError.value = "";
  clearResultsExcept("refactor");
  runningRefactor.value = true;
  try {
    refactorResult.value = normalizeRefactor(
      await request<RefactorResult>("/workspace/refactor", {
        method: "POST",
        body: { code: source.code, language: source.manualLanguage ?? source.language ?? "plaintext", filename: source.filename },
      })
    );
    refactorIndex.value = 0;
    drawerOpen.value = true;
    toast.push(
      refactorResult.value?.suggestions.length ? "Refactor suggestions ready" : "No refactor suggestions - this code looks clean",
      { tone: "success", duration: 3000 }
    );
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
        sourceA: { code: sourceA.code, language: sourceA.manualLanguage ?? sourceA.language ?? "plaintext", filename: sourceA.filename },
        sourceB: { code: sourceB.code, language: sourceB.manualLanguage ?? sourceB.language ?? "plaintext", filename: sourceB.filename },
        weightProfileId: workspace.weightProfileId ?? undefined,
      },
    });
    drawerOpen.value = true;
    toast.push("Comparison complete", { tone: "success", duration: 3000 });
  } catch (err) {
    actionError.value = err instanceof Error ? err.message : "Comparison failed";
  } finally {
    runningCompare.value = false;
  }
}
</script>

<template>
  <div class="flex flex-col gap-4 -m-4 p-4 sm:-m-margin sm:p-margin pb-6 lg:pb-[calc(var(--action-bar-h)+1.5rem)] min-h-[calc(100dvh-64px)]" :style="{ '--action-bar-h': `${actionBarHeight}px` }">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 class="font-display-lg text-display-lg text-on-surface mb-1">Code Comparison Workspace</h1>
        <p class="text-body-sm text-on-surface-variant">Paste, upload, or link two code sources for pairwise AI comparison and per-side analysis.</p>
      </div>
      <div class="shrink-0 flex flex-wrap items-center justify-end gap-2">
        <!-- Weighting profile: sits at the top because it affects every score on the page. -->
        <div class="flex items-center gap-1 rounded-lg border border-outline-variant bg-surface-container pl-3 pr-1" title="Weighting profile used to score runs">
          <span class="material-symbols-outlined text-[18px] text-on-surface-variant">tune</span>
          <span class="text-label-caps font-label-caps uppercase text-on-surface-variant">Profile</span>
          <AppSelect
            v-model="workspace.weightProfileId"
            :options="profileOptions"
            aria-label="Weighting profile"
            align="end"
            :min-menu-width="260"
            button-class="rounded-md px-2 py-2 font-medium hover:bg-surface-container-high max-w-[220px]"
          />
          <NuxtLink to="/settings/weight-profiles" class="rounded px-2 py-1 text-label-caps font-label-caps text-primary hover:bg-primary/10">Manage</NuxtLink>
        </div>
        <button
          :disabled="!workspace.hasContent"
          class="px-3 py-2 rounded-lg border border-outline-variant text-on-surface-variant hover:bg-surface-container-high transition-colors flex items-center gap-2 text-body-sm font-medium disabled:opacity-40"
          @click="confirmingClear = true"
        >
          <span class="material-symbols-outlined text-[18px]">delete_sweep</span>
          Clear workspace
        </button>
        <NuxtLink
          to="/workspace/history"
          class="px-3 py-2 rounded-lg border border-outline-variant text-on-surface-variant hover:bg-surface-container-high transition-colors flex items-center gap-2 text-body-sm font-medium"
        >
          <span class="material-symbols-outlined text-[18px]">history</span>
          History
        </NuxtLink>
      </div>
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

    <section v-if="inputMode === 'file'" class="flex flex-col sm:flex-row gap-4">
      <FileDropZone
        label="Upload or drop a file for Source A"
        hint="Saved to S3 · up to 200 KB"
        :accept="SOURCE_FILE_ACCEPT"
        :progress="uploadProgress.A"
        :error="uploadError.A"
        @select="uploadSourceFile('A', $event)"
      />
      <FileDropZone
        label="Upload or drop a file for Source B"
        hint="Saved to S3 · up to 200 KB"
        :accept="SOURCE_FILE_ACCEPT"
        :progress="uploadProgress.B"
        :error="uploadError.B"
        @select="uploadSourceFile('B', $event)"
      />
    </section>

    <section v-else-if="inputMode === 'zip'" class="flex gap-4">
      <FileDropZone
        label="Upload or drop a ZIP archive"
        hint="Saved to S3 · up to 10 MB · up to two files load straight into A and B, otherwise you choose"
        accept=".zip,application/zip"
        :progress="uploadProgress.zip"
        :error="uploadError.zip"
        @select="uploadZip"
      />
    </section>

    <section v-else-if="inputMode === 'url'" class="flex flex-col sm:flex-row gap-4">
      <div class="flex-1 flex gap-2">
        <input v-model="urlA" type="text" inputmode="url" aria-label="URL for Source A" placeholder="Raw file URL for Source A" class="flex-1 bg-surface border rounded px-3 py-2 text-body-sm input-field outline-none text-on-surface" :class="urlError.A ? 'border-error' : 'border-outline-variant'" @input="urlError.A = ''" @keydown.enter.prevent="fetchFromUrl('A')">
        <button :disabled="fetchingUrl.A" class="bg-primary text-on-primary px-4 py-2 rounded text-body-sm font-medium disabled:opacity-60 flex items-center gap-2" @click="fetchFromUrl('A')">
          <span v-if="fetchingUrl.A" class="material-symbols-outlined animate-spin text-[16px]">progress_activity</span>{{ fetchingUrl.A ? "Fetching…" : "Fetch" }}
        </button>
      </div>
      <div class="flex-1 flex gap-2">
        <input v-model="urlB" type="text" inputmode="url" aria-label="URL for Source B" placeholder="Raw file URL for Source B" class="flex-1 bg-surface border rounded px-3 py-2 text-body-sm input-field outline-none text-on-surface" :class="urlError.B ? 'border-error' : 'border-outline-variant'" @input="urlError.B = ''" @keydown.enter.prevent="fetchFromUrl('B')">
        <button :disabled="fetchingUrl.B" class="bg-primary text-on-primary px-4 py-2 rounded text-body-sm font-medium disabled:opacity-60 flex items-center gap-2" @click="fetchFromUrl('B')">
          <span v-if="fetchingUrl.B" class="material-symbols-outlined animate-spin text-[16px]">progress_activity</span>{{ fetchingUrl.B ? "Fetching…" : "Fetch" }}
        </button>
      </div>
    </section>
    <section v-if="urlError.A || urlError.B" class="flex gap-4">
      <ErrorTerminal v-if="urlError.A" class="flex-1" :message="urlError.A" />
      <ErrorTerminal v-if="urlError.B" class="flex-1" :message="urlError.B" />
    </section>

    <section class="flex flex-col">
     <div ref="editorRow" class="flex flex-col lg:flex-row items-stretch lg:items-start gap-4 lg:gap-0" :style="{ '--split': `calc(${splitPercent}% - 8px)` }">
      <div class="flex flex-col gap-2 min-w-0 lg:shrink-0 lg:grow-0 lg:[flex-basis:var(--split)]">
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
          :height="editorHeight"
          :findings="findingsA"
          :max-chars="MAX_SOURCE_CHARS"
          @update:code="sourceA.code = $event"
          @update:filename="sourceA.filename = $event"
          @update:manual-language="sourceA.manualLanguage = $event"
          @language-detected="onLanguageDetected('A', $event)"
          @pasted="setMode('paste')"
        />
        <p v-if="unsupportedMessage('A')" role="alert" class="flex items-start gap-2 rounded-lg border border-error bg-error-container/20 px-3 py-2 text-body-sm text-error">
          <span class="material-symbols-outlined text-[18px] shrink-0">block</span>
          <span>{{ unsupportedMessage('A') }}</span>
        </p>
      </div>

      <!-- Drag to change how the row is split between the two editors. -->
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize editors: drag, or use the left and right arrow keys. Double-click to reset."
        :aria-valuenow="Math.round(splitPercent)"
        :aria-valuemin="SPLIT.min"
        :aria-valuemax="SPLIT.max"
        tabindex="0"
        title="Drag to resize · double-click to reset"
        class="group relative hidden lg:flex w-4 shrink-0 cursor-col-resize touch-none items-center justify-center self-stretch outline-none"
        @pointerdown="splitDrag.start"
        @keydown="onSplitKey"
        @dblclick="resetLayout"
      >
        <span class="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 transition-colors" :class="splitDrag.dragging.value ? 'bg-primary' : 'bg-outline-variant group-hover:bg-primary/60 group-focus-visible:bg-primary'" />
        <span class="relative h-12 w-1.5 rounded-full transition-colors" :class="splitDrag.dragging.value ? 'bg-primary' : 'bg-outline group-hover:bg-primary group-focus-visible:bg-primary'" />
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
          :height="editorHeight"
          :findings="findingsB"
          :max-chars="MAX_SOURCE_CHARS"
          @update:code="sourceB.code = $event"
          @update:filename="sourceB.filename = $event"
          @update:manual-language="sourceB.manualLanguage = $event"
          @language-detected="onLanguageDetected('B', $event)"
          @pasted="setMode('paste')"
        />
        <p v-if="unsupportedMessage('B')" role="alert" class="flex items-start gap-2 rounded-lg border border-error bg-error-container/20 px-3 py-2 text-body-sm text-error">
          <span class="material-symbols-outlined text-[18px] shrink-0">block</span>
          <span>{{ unsupportedMessage('B') }}</span>
        </p>
      </div>
     </div>

      <!-- Drag to change the height of both editors together. -->
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize editor height: drag, or use the up and down arrow keys. Double-click to reset."
        :aria-valuenow="editorHeight"
        :aria-valuemin="EDITOR_HEIGHT.min"
        :aria-valuemax="EDITOR_HEIGHT.max"
        tabindex="0"
        title="Drag to resize · double-click to reset"
        class="group mt-1 flex h-4 shrink-0 cursor-row-resize touch-none items-center justify-center outline-none"
        @pointerdown="heightDrag.start"
        @keydown="onHeightKey"
        @dblclick="resetLayout"
      >
        <span class="h-1.5 w-16 rounded-full transition-colors" :class="heightDrag.dragging.value ? 'bg-primary' : 'bg-outline group-hover:bg-primary group-focus-visible:bg-primary'" />
      </div>
    </section>

    <section
      ref="actionBarEl"
      class="rounded-lg border lg:rounded-none lg:border-x-0 lg:border-b-0 px-3 lg:px-margin lg:fixed lg:bottom-0 lg:left-64 lg:z-20 py-3 lg:py-4 flex flex-wrap items-center gap-4 bg-surface-container border-t border-outline-variant shadow-[0_-4px_12px_rgba(0,0,0,0.08)]"
      :class="isResizingDrawer ? '' : 'transition-[right] duration-300'"
      :style="{ right: drawerOpen && hasDrawerContent ? `${drawerWidth}px` : '0px' }"
    >
      <ModeSwitch :model-value="traceMode" :trace="switchSubject.trace" :has-result="switchSubject.has" :running="anyRunning" @update:model-value="setTraceMode" />
      <div class="flex items-center gap-2 border border-outline-variant rounded-lg px-2 py-1">
        <AppSelect v-model="staticTarget" :options="TARGET_OPTIONS" aria-label="Source for static analysis" placement="top" button-class="rounded-md px-2 py-2 hover:bg-surface-container-high" />
        <button
          :disabled="!canRun(staticTarget) || runningStatic"
          :title="runHint(staticTarget)"
          :aria-busy="runningStatic"
          class="bg-primary text-on-primary px-4 py-2 rounded-lg flex items-center gap-2 font-bold hover:shadow-lg transition-all active:scale-[0.98] disabled:opacity-50"
          @click="runStaticAnalysis(targetSides(staticTarget))"
        >
          <span class="material-symbols-outlined" :class="runningStatic ? 'animate-spin' : ''">{{ runningStatic ? "progress_activity" : "analytics" }}</span>
          {{ runningStatic ? "Analyzing…" : "Run Static Analysis" }}
        </button>
      </div>
      <div class="flex items-center gap-2 border border-outline-variant rounded-lg px-2 py-1">
        <AppSelect v-model="dynamicTarget" :options="TARGET_OPTIONS" aria-label="Source for dynamic analysis" placement="top" button-class="rounded-md px-2 py-2 hover:bg-surface-container-high" />
        <button
          :disabled="!canRun(dynamicTarget) || runningDynamic"
          :title="runHint(dynamicTarget)"
          :aria-busy="runningDynamic"
          class="bg-secondary text-on-secondary px-4 py-2 rounded-lg flex items-center gap-2 font-bold hover:shadow-lg transition-all active:scale-[0.98] disabled:opacity-50"
          @click="runDynamicAnalysis(targetSides(dynamicTarget))"
        >
          <span class="material-symbols-outlined" :class="runningDynamic ? 'animate-spin' : ''">{{ runningDynamic ? "progress_activity" : "query_stats" }}</span>
          {{ runningDynamic ? "Running…" : "Run Dynamic Analysis" }}
        </button>
      </div>
      <div class="flex items-center gap-2 border border-outline-variant rounded-lg px-2 py-1">
        <AppSelect v-model="refactorSide" :options="SIDE_OPTIONS" aria-label="Source to refactor" placement="top" button-class="rounded-md px-2 py-2 hover:bg-surface-container-high" />
        <button
          :disabled="!hasCode(refactorSide) || runningRefactor"
          :title="refactorHint"
          :aria-busy="runningRefactor"
          class="bg-tertiary text-on-tertiary px-4 py-2 rounded-lg flex items-center gap-2 font-bold hover:shadow-lg transition-all active:scale-[0.98] disabled:opacity-50"
          @click="runRefactor"
        >
          <span class="material-symbols-outlined" :class="runningRefactor ? 'animate-spin' : ''">{{ runningRefactor ? "progress_activity" : "auto_fix_high" }}</span>
          {{ runningRefactor ? "Generating…" : "Generate Refactor" }}
        </button>
      </div>
      <span v-if="compareHint && !runningCompare" class="ml-auto text-body-sm text-on-surface-variant" role="status">{{ compareHint }}</span>
      <button
        :disabled="!bothLoaded || runningCompare"
        :title="compareHint"
        :aria-busy="runningCompare"
        class="bg-surface-container-highest border border-outline-variant text-on-surface px-6 py-2.5 rounded-lg flex items-center gap-2 font-bold hover:bg-surface-container-high transition-all active:scale-[0.98] disabled:opacity-50"
        @click="runCompare"
      >
        <span class="material-symbols-outlined" :class="runningCompare ? 'animate-spin' : ''">{{ runningCompare ? "progress_activity" : "compare_arrows" }}</span>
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

    <div v-if="runningStatic || runningDynamic || runningCompare || runningRefactor || loadingRun" class="flex items-center gap-3 rounded-lg border border-outline-variant bg-surface-container px-4 py-3 text-body-sm text-on-surface-variant" role="status" aria-live="polite">
      <span class="material-symbols-outlined animate-spin text-primary text-[20px]">progress_activity</span>
      {{ loadingRun ? "Loading saved run…" : runningCompare ? "Comparing both sources — this can take up to a minute…" : runningRefactor ? "Generating refactor suggestions — this can take up to a minute…" : runningDynamic ? "Running code in the sandbox…" : "Analysing…" }}
    </div>

    <ErrorTerminal v-if="actionError" :message="actionError" />

    <section v-if="staticResults.A || staticResults.B" id="static-results" class="grid grid-cols-1 lg:grid-cols-2 gap-4">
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
                :disabled="exportingPdf[side] || traceMode === 'trace'"
                :title="traceMode === 'trace' ? 'Switch to Report to export the PDF' : ''"
                class="text-body-sm px-2.5 py-1 rounded bg-primary text-on-primary hover:bg-primary-container transition-colors flex items-center gap-1 disabled:opacity-60"
                @click="exportStaticAnalysisPdf(side)"
              >
                <span class="material-symbols-outlined text-[16px]">picture_as_pdf</span>
                {{ exportingPdf[side] ? "Exporting…" : "Export PDF" }}
              </button>
            </div>
          </div>

          <div v-if="traceMode === 'trace'" class="p-3 bg-surface-container">
            <TraceTerminal :trace="staticResults[side]!.trace ?? null" :run-id="staticResults[side]!.runId ?? null" :missing="staticResults[side]!.traceMissing ?? 'unavailable'" @toggle-mode="toggleTraceMode" />
          </div>
          <div v-else :ref="(el) => setReportRef(side, el as Element | null)" class="max-h-[28rem] overflow-y-auto bg-surface-container">
            <StaticAnalysisReport :result="staticResults[side]!" :probe="probeFor(side)" :section-open="sectionOpen[side]" @toggle-section="toggleSection(side, $event)" />
          </div>
        </div>
      </div>
    </section>

    <template v-for="side in (['A', 'B'] as const)" :key="`static-modal-${side}`">
      <AppModal v-model="maximized.static[side]" :title="`Static Analysis — Source ${side}`" size="xl" tall body-class="bg-surface-container">
        <template #header>
          <template v-if="staticResults[side]">
            <span class="text-label-caps font-label-caps text-on-surface-variant uppercase">ECQS</span>
            <span class="font-code-md text-code-md font-bold" :class="interpretationColor(staticResults[side]!.ecqs.interpretation)">
              {{ staticResults[side]!.ecqs.score.toFixed(1) }}
            </span>
            <span class="text-label-caps font-label-caps uppercase" :class="interpretationColor(staticResults[side]!.ecqs.interpretation)">
              {{ staticResults[side]!.ecqs.interpretation }}
            </span>
          </template>
        </template>
        <StaticAnalysisReport v-if="staticResults[side]" :result="staticResults[side]!" :section-open="sectionOpen[side]" @toggle-section="toggleSection(side, $event)" />
      </AppModal>
    </template>

    <section v-if="dynamicResults.A || dynamicResults.B" id="dynamic-results" class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div v-for="side in (['A', 'B'] as const)" :key="side">
        <div v-if="dynamicResults[side]" class="bg-surface-container border border-outline-variant rounded-lg overflow-hidden">
          <div class="px-4 py-2 bg-surface-container-highest border-b border-outline-variant flex items-center justify-between gap-3">
            <span class="font-headline-md text-headline-md text-on-surface">Dynamic Analysis — Source {{ side }}</span>
            <div class="flex items-center gap-2">
              <span v-if="dynamicResults[side]!.supported" class="text-code-xs font-code-xs text-on-surface-variant">
                exit {{ dynamicResults[side]!.exitCode }} · {{ dynamicResults[side]!.durationMs }}ms<template v-if="dynamicResults[side]!.timedOut"> · <span class="text-error font-bold">timed out</span></template><template v-if="dynamicResults[side]!.probe?.peakMemoryMb != null"> · peak {{ dynamicResults[side]!.probe!.peakMemoryMb }} MB</template><template v-if="dynamicResults[side]!.probe?.cpuTimeMs != null"> · cpu {{ dynamicResults[side]!.probe!.cpuTimeMs }}ms</template>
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
          <div v-if="traceMode === 'trace'" class="p-3">
            <TraceTerminal :trace="dynamicResults[side]!.trace ?? null" :run-id="dynamicResults[side]!.runId ?? null" :missing="dynamicResults[side]!.traceMissing ?? 'unavailable'" @toggle-mode="toggleTraceMode" />
          </div>
          <div v-else-if="!dynamicResults[side]!.supported" class="p-4 text-body-sm text-on-surface-variant">
            Dynamic execution supports: {{ dynamicResults[side]!.supportedLanguages.join(", ") }}.
          </div>
          <div v-else class="p-4">
            <ErrorTerminal :message="dynamicResults[side]!.output" label="Output" />
          </div>
        </div>
      </div>
    </section>

    <template v-for="side in (['A', 'B'] as const)" :key="`dynamic-modal-${side}`">
      <AppModal v-model="maximized.dynamic[side]" :title="`Dynamic Analysis — Source ${side}`" size="xl" tall body-class="flex flex-col">
        <template #header>
          <span v-if="dynamicResults[side]?.supported" class="text-code-xs font-code-xs text-on-surface-variant">
            exit {{ dynamicResults[side]!.exitCode }} · {{ dynamicResults[side]!.durationMs }}ms<template v-if="dynamicResults[side]!.timedOut"> · <span class="text-error font-bold">timed out</span></template><template v-if="dynamicResults[side]!.probe?.peakMemoryMb != null"> · peak {{ dynamicResults[side]!.probe!.peakMemoryMb }} MB</template><template v-if="dynamicResults[side]!.probe?.cpuTimeMs != null"> · cpu {{ dynamicResults[side]!.probe!.cpuTimeMs }}ms</template>
          </span>
        </template>
        <template v-if="dynamicResults[side]">
          <div v-if="!dynamicResults[side]!.supported" class="p-4 text-body-sm text-on-surface-variant">
            Dynamic execution supports: {{ dynamicResults[side]!.supportedLanguages.join(", ") }}.
          </div>
          <div v-else class="min-h-0 flex-1 p-4">
            <ErrorTerminal :message="dynamicResults[side]!.output" label="Output" class="flex h-full flex-col" pre-class="flex-1 overflow-auto" />
          </div>
        </template>
      </AppModal>
    </template>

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
          class="absolute left-0 top-0 bottom-0 w-3 -translate-x-1/2 cursor-col-resize touch-none z-10 group"
          title="Drag to resize"
          @pointerdown="startDrawerResize"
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
          <TraceTerminal v-if="traceMode === 'trace' && drawerSubject" :trace="drawerSubject.trace ?? null" :run-id="drawerSubject.runId ?? null" :missing="drawerSubject.traceMissing ?? 'unavailable'" @toggle-mode="toggleTraceMode" />
          <section v-if="compareResult && traceMode === 'report'" ref="compareSectionRef" class="bg-surface-container border border-outline-variant rounded-lg p-4">
            <div class="flex items-center justify-between gap-3 mb-2">
              <span class="bg-primary text-on-primary text-label-caps font-label-caps px-3 py-1 rounded-full uppercase tracking-wider">
                Winner: {{ compareOutcome(compareResult).label }}
              </span>
              <button
                data-pdf-hide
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

            <div class="border-t border-outline-variant pt-3 mb-4">
              <h4 class="text-label-caps font-label-caps text-secondary uppercase tracking-wider mb-2">Component Comparison</h4>
              <CompareRadarChart
                :a="radarValues.A"
                :b="radarValues.B"
                label-a="Source A"
                label-b="Source B"
              />
            </div>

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

          <section v-if="refactorResult && traceMode === 'report'" ref="refactorSectionRef" class="bg-surface-container border border-outline-variant rounded-lg overflow-hidden">
            <div data-pdf-hide class="px-4 py-3 border-b border-outline-variant bg-surface-container-highest flex flex-col gap-2">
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
            </div>
            <RefactorSlider v-model:index="refactorIndex" :suggestions="refactorResult.suggestions" />
          </section>
        </div>
      </div>
    </Teleport>

    <AppModal v-model="refactorFullscreen" title="Refactor suggestions" size="xl">
      <RefactorSlider
        v-if="refactorResult"
        v-model:index="refactorIndex"
        :suggestions="refactorResult.suggestions"
        layout="split"
        max-height-class="max-h-[60vh]"
      />
    </AppModal>

    <ZipPickerModal
      v-model="zipPicker.open"
      :file-name="zipPicker.name"
      :files="zipPicker.files"
      :skipped="zipPicker.skipped"
      :truncated="zipPicker.truncated"
      :loading="zipPicker.loading"
      @confirm="confirmZipChoice"
    />

    <ConfirmDialog
      v-model="confirmingClear"
      title="Clear the workspace?"
      message="Both editors and all analysis results will be removed. Saved runs in History are not affected."
      confirm-label="Clear workspace"
      tone="danger"
      @confirm="clearWorkspace"
    />
  </div>
</template>
