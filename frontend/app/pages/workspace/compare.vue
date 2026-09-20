<script setup lang="ts">
import JSZip from "jszip";

definePageMeta({ middleware: "auth", layout: "app" });
useHead({ title: "Code Comparison Workspace | ECQS" });

interface Side {
  filename: string;
  code: string;
  language: string | null;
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
interface CompareResult {
  winner: "A" | "B" | "tie";
  summary: string;
  differences: string[];
}

const { request } = useApi();

const sourceA = reactive<Side>({ filename: "source_a.txt", code: "", language: null });
const sourceB = reactive<Side>({ filename: "source_b.txt", code: "", language: null });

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

function onLanguageDetected(side: "A" | "B", language: string) {
  (side === "A" ? sourceA : sourceB).language = language;
}

function signalStats(side: "A" | "B"): { label: string; value: string }[] {
  const s = staticResults[side]?.signals;
  if (!s) return [];
  return [
    { label: "Avg. cyclomatic complexity", value: s.avgCyclomaticComplexity.toFixed(1) },
    { label: "Max. cyclomatic complexity", value: s.maxCyclomaticComplexity.toFixed(1) },
    { label: "Duplication", value: `${s.duplicationPercent.toFixed(0)}%` },
    { label: "Avg. function length", value: `${s.avgFunctionLength.toFixed(1)} lines` },
    { label: "Doc coverage", value: `${s.docCoveragePercent.toFixed(0)}%` },
    { label: "Error-handling coverage", value: `${s.errorHandlingCoveragePercent.toFixed(0)}%` },
    { label: "Logging coverage", value: `${s.loggingCoveragePercent.toFixed(0)}%` },
  ];
}

const COMPONENT_ROWS: { key: string; label: string }[] = [
  { key: "maintainability", label: "Maintainability" },
  { key: "architecturalIntegrity", label: "Architectural Integrity" },
  { key: "security", label: "Security" },
  { key: "testing", label: "Testing" },
  { key: "documentation", label: "Documentation" },
  { key: "performance", label: "Performance" },
];
const COMPONENT_KEYS = new Set(COMPONENT_ROWS.map((c) => c.key));

// Mirrors the subset of frontend/app/pages/analyses/[id]/results.vue's
// SIGNAL_METADATA relevant to the metrics a single-snippet ECQS report can
// emit (see workspace.service.ts's buildEcqsReport) — same labels/units so a
// metric reads identically whether it came from a full submission or a
// pasted snippet.
const METRIC_METADATA: Record<string, { label: string; unit?: "%" | "count" }> = {
  eslintErrorDensity: { label: "ESLint Error Density", unit: "%" },
  eslintWarningDensity: { label: "ESLint Warning Density", unit: "%" },
  duplicationPercent: { label: "Code Duplication", unit: "%" },
  avgFunctionLength: { label: "Avg. Function Length", unit: "count" },
  avgCyclomaticComplexity: { label: "Avg. Cyclomatic Complexity", unit: "count" },
  docCoveragePercent: { label: "Documentation Coverage", unit: "%" },
  secretsFound: { label: "Hardcoded Secrets Found", unit: "count" },
  owaspFindingsCount: { label: "OWASP Pattern Findings", unit: "count" },
  godClassCandidates: { label: "God Class Candidates", unit: "count" },
  circularDependencyCount: { label: "Circular Dependencies", unit: "count" },
};

function humanizeMetricName(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());
}

function formatMetricValue(name: string, value: number): string {
  const meta = METRIC_METADATA[name];
  const formatted = value.toFixed(Number.isInteger(value) ? 0 : 1);
  return meta?.unit === "%" ? `${formatted}%` : formatted;
}

// Backend sends benchmarks ordered highest-to-lowest ({min:85,...},
// {min:70,...}, ...) with no explicit upper bound — derive one from the
// previous (higher) tier's min so the table reads as a real range instead of
// every row ending in "100".
function benchmarkRanges(side: "A" | "B") {
  const benchmarks = staticResults[side]?.ecqs.methodology.benchmarks ?? [];
  return benchmarks.map((b, i) => ({
    label: b.label,
    range: i === 0 ? `${b.min}+` : `${b.min} – ${(benchmarks[i - 1]!.min - 0.1).toFixed(1)}`,
  }));
}

function componentRows(side: "A" | "B") {
  const breakdown = staticResults[side]?.ecqs.breakdown;
  if (!breakdown) return [];
  return COMPONENT_ROWS.map((c) => ({ ...c, entry: breakdown[c.key] }));
}

function metricRows(side: "A" | "B") {
  const breakdown = staticResults[side]?.ecqs.breakdown;
  if (!breakdown) return [];
  return Object.entries(breakdown)
    .filter(([name]) => !COMPONENT_KEYS.has(name))
    .map(([name, entry]) => ({
      name,
      label: METRIC_METADATA[name]?.label ?? humanizeMetricName(name),
      display: formatMetricValue(name, entry.value),
      interpretation: entry.interpretation,
    }));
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

type SectionKey = "breakdown" | "methodology" | "summary" | "eslint";
const sectionOpen = reactive<Record<"A" | "B", Record<SectionKey, boolean>>>({
  A: { breakdown: false, methodology: false, summary: true, eslint: true },
  B: { breakdown: false, methodology: false, summary: true, eslint: true },
});
function toggleSection(side: "A" | "B", section: SectionKey) {
  sectionOpen[side][section] = !sectionOpen[side][section];
}

const reportRefs = reactive<{ A: HTMLElement | null; B: HTMLElement | null }>({ A: null, B: null });
function setReportRef(side: "A" | "B", el: Element | null) {
  reportRefs[side] = el as HTMLElement | null;
}

const exportingPdf = reactive<{ A: boolean; B: boolean }>({ A: false, B: false });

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

  // The report container is deliberately max-height + scrollable on screen
  // (so the panel doesn't grow the whole page) — html2canvas only rasterises
  // what's visible, so temporarily lift that constraint for the capture or
  // the PDF would be cropped to whatever was scrolled into view.
  const previousMaxHeight = el.style.maxHeight;
  const previousOverflow = el.style.overflow;
  el.style.maxHeight = "none";
  el.style.overflow = "visible";

  try {
    const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas"), import("jspdf")]);

    const resolvedBg = getComputedStyle(el).backgroundColor;
    const bg = resolvedBg && resolvedBg !== "rgba(0, 0, 0, 0)" ? resolvedBg : "#ffffff";
    const canvas = await html2canvas(el, { backgroundColor: bg, scale: 2, useCORS: true });

    const pdf = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const margin = 32;
    const contentWidth = pageWidth - margin * 2;
    const contentHeight = pageHeight - margin * 2;
    const headerHeight = 54;

    pdf.setFontSize(16);
    pdf.setTextColor(20, 20, 20);
    pdf.text("ECQS Snippet Report", margin, margin + 6);
    pdf.setFontSize(9);
    pdf.setTextColor(110, 110, 110);
    pdf.text(`Source ${side} — ${(side === "A" ? sourceA : sourceB).filename}`, margin, margin + 22);
    pdf.text(`Generated ${new Date().toLocaleString()}`, margin, margin + 35);

    const scaleFactor = contentWidth / canvas.width;
    const firstPageCanvasPx = (contentHeight - headerHeight) / scaleFactor;
    const pageCanvasPx = contentHeight / scaleFactor;

    let renderedPx = 0;
    let pageIndex = 0;

    while (renderedPx < canvas.height) {
      const sliceHeightPx = Math.min(pageIndex === 0 ? firstPageCanvasPx : pageCanvasPx, canvas.height - renderedPx);
      const sliceCanvas = document.createElement("canvas");
      sliceCanvas.width = canvas.width;
      sliceCanvas.height = sliceHeightPx;
      const ctx = sliceCanvas.getContext("2d");
      ctx?.drawImage(canvas, 0, renderedPx, canvas.width, sliceHeightPx, 0, 0, canvas.width, sliceHeightPx);

      const sliceData = sliceCanvas.toDataURL("image/png");
      const sliceHeightPt = sliceHeightPx * scaleFactor;
      const y = pageIndex === 0 ? margin + headerHeight : margin;
      pdf.addImage(sliceData, "PNG", margin, y, contentWidth, sliceHeightPt);

      renderedPx += sliceHeightPx;
      pageIndex += 1;
      if (renderedPx < canvas.height) pdf.addPage();
    }

    const totalPages = pdf.getNumberOfPages();
    for (let p = 1; p <= totalPages; p++) {
      pdf.setPage(p);
      pdf.setFontSize(8);
      pdf.setTextColor(150, 150, 150);
      pdf.text(`ECQS Enterprise · Page ${p} of ${totalPages}`, pageWidth / 2, pageHeight - 16, { align: "center" });
    }

    pdf.save(`ecqs-report-source-${side}.pdf`);
  } finally {
    el.style.maxHeight = previousMaxHeight;
    el.style.overflow = previousOverflow;
    Object.assign(sectionOpen[side], previousSectionState);
    exportingPdf[side] = false;
  }
}

async function runStaticAnalysis() {
  actionError.value = "";
  runningStatic.value = true;
  try {
    const jobs: Promise<void>[] = [];
    if (sourceA.code.trim()) {
      jobs.push(
        request<StaticResult>("/workspace/static-analysis", {
          method: "POST",
          body: { code: sourceA.code, language: sourceA.language ?? "plaintext" },
        }).then((r) => {
          staticResults.A = r;
        })
      );
    }
    if (sourceB.code.trim()) {
      jobs.push(
        request<StaticResult>("/workspace/static-analysis", {
          method: "POST",
          body: { code: sourceB.code, language: sourceB.language ?? "plaintext" },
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
  runningRefactor.value = true;
  refactorResult.value = null;
  try {
    refactorResult.value = await request<RefactorResult>("/workspace/refactor", {
      method: "POST",
      body: { code: source.code, language: source.language ?? "plaintext", filename: source.filename },
    });
  } catch (err) {
    actionError.value = err instanceof Error ? err.message : "Refactor generation failed";
  } finally {
    runningRefactor.value = false;
  }
}

async function runCompare() {
  if (!bothLoaded.value) return;
  actionError.value = "";
  runningCompare.value = true;
  compareResult.value = null;
  try {
    compareResult.value = await request<CompareResult>("/workspace/compare", {
      method: "POST",
      body: {
        sourceA: { code: sourceA.code, language: sourceA.language ?? "plaintext", filename: sourceA.filename },
        sourceB: { code: sourceB.code, language: sourceB.language ?? "plaintext", filename: sourceB.filename },
      },
    });
  } catch (err) {
    actionError.value = err instanceof Error ? err.message : "Comparison failed";
  } finally {
    runningCompare.value = false;
  }
}
</script>

<template>
  <div class="flex flex-col gap-4 -m-margin p-margin pb-24 min-h-[calc(100vh-64px)]">
    <div>
      <h1 class="font-display-lg text-display-lg text-on-surface mb-1">Code Comparison Workspace</h1>
      <p class="text-body-sm text-on-surface-variant">Paste, upload, or link two code sources for pairwise AI comparison and per-side analysis.</p>
    </div>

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
    <section v-if="urlError.A || urlError.B" class="flex gap-4 text-body-sm text-error">
      <p v-if="urlError.A" class="flex-1">{{ urlError.A }}</p>
      <p v-if="urlError.B" class="flex-1">{{ urlError.B }}</p>
    </section>

    <section class="flex gap-4 flex-1">
      <CodeEditorPanel
        label="Source A"
        :code="sourceA.code"
        :filename="sourceA.filename"
        @update:code="sourceA.code = $event"
        @update:filename="sourceA.filename = $event"
        @language-detected="onLanguageDetected('A', $event)"
      />
      <CodeEditorPanel
        label="Source B"
        :code="sourceB.code"
        :filename="sourceB.filename"
        @update:code="sourceB.code = $event"
        @update:filename="sourceB.filename = $event"
        @language-detected="onLanguageDetected('B', $event)"
      />
    </section>

    <section class="fixed bottom-0 left-64 right-0 z-20 px-margin py-4 flex flex-wrap items-center gap-4 bg-surface-container border-t border-outline-variant shadow-[0_-4px_12px_rgba(0,0,0,0.08)]">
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
    </section>

    <p v-if="actionError" class="text-body-sm text-error">{{ actionError }}</p>

    <section v-if="compareResult" class="bg-surface-container border border-outline-variant rounded-lg p-6">
      <div class="flex items-center gap-3 mb-2">
        <span class="bg-primary text-on-primary text-label-caps font-label-caps px-3 py-1 rounded-full uppercase tracking-wider">
          Winner: {{ compareResult.winner === "tie" ? "Tie" : `Source ${compareResult.winner}` }}
        </span>
      </div>
      <p class="text-body-md text-on-surface mb-3">{{ compareResult.summary }}</p>
      <ul class="space-y-1">
        <li v-for="(d, i) in compareResult.differences" :key="i" class="text-body-sm text-on-surface-variant flex gap-2">
          <span class="material-symbols-outlined text-[16px] text-primary">arrow_right</span>{{ d }}
        </li>
      </ul>
    </section>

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
            <div class="border-b border-outline-variant">
              <button
                class="w-full px-4 py-1.5 bg-surface-container-low text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider flex items-center justify-between hover:bg-surface-container-high transition-colors"
                @click="toggleSection(side, 'breakdown')"
              >
                <span>ECQS Breakdown Report</span>
                <span class="material-symbols-outlined text-[16px]">{{ sectionOpen[side].breakdown ? "expand_less" : "expand_more" }}</span>
              </button>
              <template v-if="sectionOpen[side].breakdown">
                <table class="w-full text-left border-collapse text-body-sm">
                  <thead>
                    <tr class="border-b border-outline-variant">
                      <th class="px-4 py-1.5 text-label-caps font-label-caps text-on-surface-variant">Dimension</th>
                      <th class="px-4 py-1.5 text-label-caps font-label-caps text-on-surface-variant text-center">Weight</th>
                      <th class="px-4 py-1.5 text-label-caps font-label-caps text-on-surface-variant text-right">Score</th>
                      <th class="px-4 py-1.5 text-label-caps font-label-caps text-on-surface-variant text-right">Interpretation</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-outline-variant">
                    <tr v-for="c in componentRows(side)" :key="c.key">
                      <td class="px-4 py-1.5 font-medium text-on-surface">{{ c.label }}</td>
                      <td class="px-4 py-1.5 text-center text-on-surface-variant">{{ Math.round((c.entry?.weight ?? 0) * 100) }}%</td>
                      <td class="px-4 py-1.5 font-code-xs text-code-xs text-right">{{ (c.entry?.value ?? 0).toFixed(1) }}</td>
                      <td class="px-4 py-1.5 text-right font-medium" :class="interpretationColor(c.entry?.interpretation ?? '')">{{ c.entry?.interpretation }}</td>
                    </tr>
                  </tbody>
                </table>
                <div class="px-4 py-1.5 text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider bg-surface-container-low">
                  Per-Metric Interpretation
                </div>
                <ul class="divide-y divide-outline-variant">
                  <li v-for="m in metricRows(side)" :key="m.name" class="px-4 py-1.5 text-body-sm flex items-center justify-between gap-3">
                    <span class="text-on-surface">{{ m.label }}</span>
                    <span class="flex items-center gap-3">
                      <span class="font-code-xs font-code-xs text-on-surface-variant">{{ m.display }}</span>
                      <span class="font-medium w-28 text-right" :class="interpretationColor(m.interpretation)">{{ m.interpretation }}</span>
                    </span>
                  </li>
                </ul>
              </template>
            </div>

            <div class="border-b border-outline-variant">
              <button
                class="w-full px-4 py-1.5 bg-surface-container-low text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider flex items-center justify-between hover:bg-surface-container-high transition-colors"
                @click="toggleSection(side, 'methodology')"
              >
                <span>Scoring Methodology</span>
                <span class="material-symbols-outlined text-[16px]">{{ sectionOpen[side].methodology ? "expand_less" : "expand_more" }}</span>
              </button>
              <div v-if="sectionOpen[side].methodology" class="p-4 space-y-4 text-body-sm">
                <p class="text-on-surface-variant">{{ staticResults[side]!.ecqs.methodology.description }}</p>

                <div>
                  <h4 class="text-label-caps font-label-caps text-on-surface-variant uppercase mb-1">Score Benchmarks</h4>
                  <table class="w-full text-left border-collapse">
                    <tbody class="divide-y divide-outline-variant">
                      <tr v-for="b in benchmarkRanges(side)" :key="b.label">
                        <td class="py-1 pr-4 font-medium" :class="interpretationColor(b.label)">{{ b.label }}</td>
                        <td class="py-1 text-on-surface-variant">{{ b.range }}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>

                <div>
                  <h4 class="text-label-caps font-label-caps text-on-surface-variant uppercase mb-1">
                    Dimensions (weighted into the ECQS score)
                  </h4>
                  <ul class="space-y-1.5">
                    <li v-for="c in componentRows(side)" :key="c.key">
                      <span class="font-medium text-on-surface">{{ c.label }}</span>
                      <span class="text-on-surface-variant"> ({{ Math.round((c.entry?.weight ?? 0) * 100) }}%)</span>
                      <span class="block text-on-surface-variant">{{ staticResults[side]!.ecqs.methodology.componentDescriptions[c.key] }}</span>
                    </li>
                  </ul>
                </div>

                <div>
                  <h4 class="text-label-caps font-label-caps text-on-surface-variant uppercase mb-1">Metrics Feeding Those Dimensions</h4>
                  <ul class="space-y-1.5">
                    <li v-for="m in metricRows(side)" :key="m.name">
                      <span class="font-medium text-on-surface">{{ m.label }}</span>
                      <span class="block text-on-surface-variant">{{ staticResults[side]!.ecqs.methodology.metricDescriptions[m.name] }}</span>
                    </li>
                  </ul>
                </div>
              </div>
            </div>

            <div class="border-b border-outline-variant">
              <button
                class="w-full px-4 py-1.5 bg-surface-container-low text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider flex items-center justify-between hover:bg-surface-container-high transition-colors"
                @click="toggleSection(side, 'summary')"
              >
                <span>Summary</span>
                <span class="material-symbols-outlined text-[16px]">{{ sectionOpen[side].summary ? "expand_less" : "expand_more" }}</span>
              </button>
              <dl v-if="sectionOpen[side].summary" class="px-4 py-2 grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2 text-body-sm">
                <div v-for="stat in signalStats(side)" :key="stat.label">
                  <dt class="text-code-xs font-code-xs text-on-surface-variant">{{ stat.label }}</dt>
                  <dd class="text-on-surface font-medium">{{ stat.value }}</dd>
                </div>
              </dl>
            </div>

            <div class="border-b border-outline-variant">
              <div class="px-4 py-1.5 bg-surface-container-low text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider">
                Security (OWASP + secrets)
              </div>
              <div
                v-if="staticResults[side]!.security.owaspFindings.length === 0 && staticResults[side]!.security.secrets.length === 0"
                class="px-4 py-2 text-body-sm text-on-surface-variant"
              >
                No OWASP patterns or secrets detected.
              </div>
              <ul v-else class="divide-y divide-outline-variant">
                <li v-for="(f, i) in staticResults[side]!.security.owaspFindings" :key="`owasp-${i}`" class="px-4 py-2 text-body-sm flex gap-3">
                  <span class="font-code-xs font-code-xs text-on-surface-variant w-12 shrink-0">L{{ f.line }}</span>
                  <span class="font-bold text-error text-[10px] w-20 shrink-0">{{ f.cweId }}</span>
                  <span class="text-on-surface">
                    {{ f.owaspCategory }}
                    <span class="block text-on-surface-variant">{{ f.remediationHint }}</span>
                  </span>
                </li>
                <li v-for="(f, i) in staticResults[side]!.security.secrets" :key="`secret-${i}`" class="px-4 py-2 text-body-sm flex gap-3">
                  <span class="font-code-xs font-code-xs text-on-surface-variant w-12 shrink-0">L{{ f.line }}</span>
                  <span class="font-bold text-error text-[10px] w-20 shrink-0">Secret</span>
                  <span class="text-on-surface">{{ f.kind }}</span>
                </li>
              </ul>
            </div>

            <div>
              <button
                class="w-full px-4 py-1.5 bg-surface-container-low text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider flex items-center justify-between hover:bg-surface-container-high transition-colors border-b border-outline-variant"
                @click="toggleSection(side, 'eslint')"
              >
                <span>ESLint Findings</span>
                <span class="material-symbols-outlined text-[16px]">{{ sectionOpen[side].eslint ? "expand_less" : "expand_more" }}</span>
              </button>
              <template v-if="sectionOpen[side].eslint">
                <div v-if="!staticResults[side]!.supported" class="p-4 text-body-sm text-on-surface-variant">
                  ESLint findings are not available for this language (tree-sitter signals above still apply).
                </div>
                <div v-else-if="staticResults[side]!.findings.length === 0" class="p-4 text-body-sm text-on-surface-variant">No ESLint issues found.</div>
                <ul v-else class="divide-y divide-outline-variant">
                  <li v-for="(f, i) in staticResults[side]!.findings" :key="i" class="px-4 py-2 text-body-sm flex gap-3">
                    <span class="font-code-xs font-code-xs text-on-surface-variant w-16 shrink-0">{{ f.line }}:{{ f.column }}</span>
                    <span :class="f.severity === 'error' ? 'text-error' : 'text-tertiary'" class="font-bold uppercase text-[10px] w-16 shrink-0">{{ f.severity }}</span>
                    <span class="text-on-surface">{{ f.message }} <span class="text-on-surface-variant">({{ f.ruleId }})</span></span>
                  </li>
                </ul>
              </template>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section v-if="dynamicResults.A || dynamicResults.B" class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div v-for="side in (['A', 'B'] as const)" :key="side">
        <div v-if="dynamicResults[side]" class="bg-surface-container border border-outline-variant rounded-lg overflow-hidden">
          <div class="px-4 py-2 bg-surface-container-highest border-b border-outline-variant flex items-center justify-between">
            <span class="font-headline-md text-headline-md text-on-surface">Dynamic Analysis — Source {{ side }}</span>
            <span v-if="dynamicResults[side]!.supported" class="text-code-xs font-code-xs text-on-surface-variant">
              exit {{ dynamicResults[side]!.exitCode }} · {{ dynamicResults[side]!.durationMs }}ms
            </span>
          </div>
          <div v-if="!dynamicResults[side]!.supported" class="p-4 text-body-sm text-on-surface-variant">
            Dynamic execution supports: {{ dynamicResults[side]!.supportedLanguages.join(", ") }}.
          </div>
          <pre v-else class="p-4 font-code-sm text-code-sm text-on-surface-variant bg-surface-container-low overflow-x-auto max-h-64 overflow-y-auto">{{ dynamicResults[side]!.output }}</pre>
        </div>
      </div>
    </section>

    <section v-if="refactorResult" class="bg-surface-container border border-outline-variant rounded-lg overflow-hidden">
      <div class="px-6 py-4 border-b border-outline-variant bg-surface-container-highest">
        <h3 class="font-headline-md text-headline-md text-on-surface">{{ refactorResult.issue }}</h3>
        <p class="text-body-sm text-on-surface-variant mt-1">{{ refactorResult.explanation }}</p>
      </div>
      <div class="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-outline-variant">
        <div class="p-4">
          <span class="text-label-caps font-label-caps text-error uppercase tracking-wider">Before</span>
          <pre class="mt-2 font-code-sm text-code-sm text-on-surface-variant bg-surface-container-low rounded p-3 overflow-x-auto">{{ refactorResult.before }}</pre>
        </div>
        <div class="p-4">
          <span class="text-label-caps font-label-caps text-primary uppercase tracking-wider">After</span>
          <pre class="mt-2 font-code-sm text-code-sm text-on-surface-variant bg-surface-container-low rounded p-3 overflow-x-auto">{{ refactorResult.after }}</pre>
        </div>
      </div>
    </section>
  </div>
</template>
