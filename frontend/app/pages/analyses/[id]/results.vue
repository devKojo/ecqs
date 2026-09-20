<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });
useHead({ title: "Analysis Results | ECQS" });

interface AnalysisDetailDTO {
  id: string;
  submissionId: string;
  status: string;
  createdAt: string;
  results: { id: string; kind: string; payload: Record<string, unknown> }[];
  metrics: { id: string; name: string; value: number }[];
}

interface MetricBreakdownEntry {
  value: number;
  weight: number;
  contribution: number;
}

interface EvaluationDTO {
  score: number;
  breakdown: Record<string, MetricBreakdownEntry>;
  mci: number | null;
  tdri: number | null;
  pri: number | null;
  createdAt: string;
}

interface AiReview {
  score?: number;
  summary?: string;
  strengths?: string[];
  concerns?: string[];
  error?: string;
}

interface OwaspFinding {
  owaspCategory: string;
  cweId: string;
  file: string;
  line: number;
  snippet: string;
  remediationHint: string;
}

interface DependencyVulnerability {
  package: string;
  version: string;
  ecosystem: string;
  vulnerabilities: { id: string; summary: string; severity: string }[];
}

interface SecurityPayload {
  owaspFindings?: OwaspFinding[];
  dependencyVulnerabilities?: DependencyVulnerability[];
}

interface WeightProfileDTO {
  id: string;
  name: string;
  description: string | null;
  weights: { ms: number; ais: number; ss: number; ts: number; ds: number; ps: number };
  isDefault: boolean;
  createdAt: string;
}

const COMPONENT_ROWS: { key: string; label: string; description: string }[] = [
  { key: "maintainability", label: "Maintainability", description: "Lint hygiene, duplication, and function size" },
  { key: "architecturalIntegrity", label: "Architectural Integrity", description: "Circular dependencies and god classes" },
  { key: "security", label: "Security", description: "OWASP patterns, secrets, and dependency CVEs" },
  { key: "testing", label: "Testing", description: "Test-to-code ratio and dynamic suite results" },
  { key: "documentation", label: "Documentation", description: "Doc comments over functions and classes" },
  { key: "performance", label: "Performance", description: "Cyclomatic complexity of functions" },
];

// Same 4-tier benchmark the workspace snippet report uses
// (workspace.service.ts's ECQS_SCORE_BENCHMARKS) — mirrored here as a plain
// constant since a full analysis's evaluation doesn't carry a
// server-computed interpretation string the way a workspace report does.
const SCORE_BENCHMARKS = [
  { min: 85, label: "Excellent" },
  { min: 70, label: "Good" },
  { min: 50, label: "Fair" },
  { min: 0, label: "Needs Attention" },
];
function interpretScore(score: number): string {
  return SCORE_BENCHMARKS.find((b) => score >= b.min)!.label;
}
const benchmarkRanges = SCORE_BENCHMARKS.map((b, i) => ({
  label: b.label,
  range: i === 0 ? `${b.min}+` : `${b.min} – ${(SCORE_BENCHMARKS[i - 1]!.min - 0.1).toFixed(1)}`,
}));

function badgeClass(interpretation: string) {
  if (interpretation === "Excellent") return "bg-secondary-container text-on-secondary-container";
  if (interpretation === "Good") return "bg-primary-fixed text-on-primary-fixed-variant";
  if (interpretation === "Fair") return "bg-tertiary-fixed text-on-tertiary-fixed";
  return "bg-error-container text-on-error-container";
}
function barClass(interpretation: string) {
  if (interpretation === "Excellent") return "bg-primary-container";
  if (interpretation === "Good") return "bg-primary";
  if (interpretation === "Fair") return "bg-tertiary";
  return "bg-error";
}
function dotClass(interpretation: string) {
  if (interpretation === "Excellent" || interpretation === "Good") return "bg-primary-container";
  if (interpretation === "Fair") return "bg-tertiary";
  return "bg-error";
}

// Human-readable label, unit, and category for every raw signal name the
// backend can emit. Anything not listed here (future signals) falls back to
// a generic camelCase-to-Title-Case humanizer with no unit, grouped under
// "Other" - so the table degrades gracefully instead of breaking.
interface SignalMeta {
  label: string;
  unit?: "%" | "count" | "ms" | "score";
  category: string;
  decimals?: number;
}

const SIGNAL_METADATA: Record<string, SignalMeta> = {
  eslintErrorDensity: { label: "ESLint Error Density", unit: "%", category: "Maintainability" },
  eslintWarningDensity: { label: "ESLint Warning Density", unit: "%", category: "Maintainability" },
  duplicationPercent: { label: "Code Duplication", unit: "%", category: "Maintainability" },
  avgFunctionLength: { label: "Avg. Function Length", unit: "count", category: "Maintainability" },
  docCoveragePercent: { label: "Documentation Coverage", unit: "%", category: "Documentation" },
  avgAfferentCoupling: { label: "Avg. Afferent Coupling", unit: "count", category: "Architecture" },
  avgEfferentCoupling: { label: "Avg. Efferent Coupling", unit: "count", category: "Architecture" },
  godClassCandidates: { label: "God Class Candidates", unit: "count", category: "Architecture" },
  circularDependencyCount: { label: "Circular Dependencies", unit: "count", category: "Architecture" },
  avgCyclomaticComplexity: { label: "Avg. Cyclomatic Complexity", unit: "count", category: "Performance" },
  functionsOverThreshold: { label: "Functions Over Complexity Threshold", unit: "count", category: "Performance" },
  testToCodeRatio: { label: "Test-to-Code Ratio", unit: "score", category: "Testing", decimals: 2 },
  errorHandlingCoveragePercent: { label: "Error Handling Coverage", unit: "%", category: "Reliability" },
  loggingCoveragePercent: { label: "Logging Coverage", unit: "%", category: "Reliability" },
  secretsFound: { label: "Hardcoded Secrets Found", unit: "count", category: "Security" },
  owaspFindingsCount: { label: "OWASP Pattern Findings", unit: "count", category: "Security" },
  dependencyVulnCriticalCount: { label: "Critical Dependency CVEs", unit: "count", category: "Security" },
  dependencyVulnHighCount: { label: "High Dependency CVEs", unit: "count", category: "Security" },
  dependencyVulnMediumCount: { label: "Medium Dependency CVEs", unit: "count", category: "Security" },
  dynamicAnalysisSuccess: { label: "Dynamic Test Suite Passed", unit: "%", category: "Testing" },
  aiQualityScore: { label: "AI Quality Score", unit: "score", category: "AI Review" },
  aiAntiPatternCount: { label: "AI-Detected Anti-Patterns", unit: "count", category: "Architecture" },
};

function humanizeSignalName(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/^./, (c) => c.toUpperCase());
}

function formatSignalValue(name: string, value: number): string {
  const meta = SIGNAL_METADATA[name];
  const decimals = meta?.decimals ?? (Number.isInteger(value) ? 0 : 1);
  const formatted = value.toFixed(decimals);
  if (meta?.unit === "%") return `${formatted}%`;
  return formatted;
}

// Known Groq/OpenAI-style rate-limit and size-limit error bodies are raw
// JSON strings from the provider - not something a reader should have to
// parse themselves. Anything unrecognized still gets a plain, honest
// fallback message instead of a wall of raw error text.
function friendlyAiErrorMessage(raw: string): string {
  if (/rate.?limit|tokens per minute|too large/i.test(raw)) {
    return "The AI review couldn't run because the source sample was too large for the current model's rate limit. Try again later or on a smaller repository.";
  }
  if (/LLM_API_KEY/i.test(raw)) {
    return "The AI review is not configured for this environment (missing API key).";
  }
  if (/could not collect a source sample/i.test(raw)) {
    return "The AI review couldn't run because no source sample could be collected from this repository.";
  }
  return "The AI review could not be completed for this analysis.";
}

const route = useRoute();
const { request } = useApi();

const analysis = ref<AnalysisDetailDTO | null>(null);
const evaluation = ref<EvaluationDTO | null>(null);
const loading = ref(true);
const notFound = ref(false);
const reportRef = ref<HTMLElement | null>(null);
const exporting = ref(false);

const weightProfiles = ref<WeightProfileDTO[]>([]);
const selectedProfileId = ref<string>("");
const evaluating = ref(false);
const evaluateError = ref("");

const submissionIdCopied = ref(false);
function fallbackCopy(text: string) {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  try {
    document.execCommand("copy");
  } catch {
    // Nothing more we can do - both copy paths are unavailable in this context.
  }
  document.body.removeChild(textarea);
}
async function copySubmissionId() {
  if (!analysis.value) return;
  const id = analysis.value.submissionId;
  // navigator.clipboard.writeText() can reject OR hang indefinitely with no
  // user-activation/permission context (observed: it never settles at all,
  // not even a rejection) - race it against a short timeout so a stuck
  // Clipboard API can never block the fallback or the "Copied!" feedback.
  const clipboardSucceeded = await Promise.race([
    navigator.clipboard?.writeText(id).then(() => true, () => false) ?? Promise.resolve(false),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 400)),
  ]);
  if (!clipboardSucceeded) fallbackCopy(id);
  submissionIdCopied.value = true;
  setTimeout(() => (submissionIdCopied.value = false), 1500);
}

const submissionId = computed(() => analysis.value?.submissionId);
const { projectId, projectName } = useProjectBreadcrumb(submissionId);
const breadcrumbItems = computed(() => [
  { label: "Dashboard", to: "/dashboard" },
  ...(projectId.value && projectName.value ? [{ label: projectName.value, to: `/projects/${projectId.value}` }] : []),
  { label: "Analysis Results" },
]);

const aiReview = computed<AiReview | null>(() => {
  const r = analysis.value?.results.find((r) => r.kind === "ai");
  return (r?.payload as AiReview) ?? null;
});

const dynamicResult = computed(() => {
  const r = analysis.value?.results.find((r) => r.kind === "dynamic");
  return r?.payload as { exitCode: number | null; output: string; durationMs: number; timedOut: boolean } | undefined;
});

const security = computed<SecurityPayload | null>(() => {
  const r = analysis.value?.results.find((r) => r.kind === "static");
  return (r?.payload as { security?: SecurityPayload } | undefined)?.security ?? null;
});

const componentScores = computed(() => {
  if (!evaluation.value) return null;
  const b = evaluation.value.breakdown;
  return {
    maintainability: b.maintainability?.value ?? 0,
    architecturalIntegrity: b.architecturalIntegrity?.value ?? 0,
    security: b.security?.value ?? 0,
    testing: b.testing?.value ?? 0,
    documentation: b.documentation?.value ?? 0,
    performance: b.performance?.value ?? 0,
  };
});

interface SignalRow {
  name: string;
  label: string;
  value: number;
  display: string;
}

const groupedSignalRows = computed(() => {
  if (!evaluation.value) return [];
  const componentKeys = new Set(COMPONENT_ROWS.map((c) => c.key));
  const entries = Object.entries(evaluation.value.breakdown).filter(([name]) => !componentKeys.has(name));

  const groups = new Map<string, SignalRow[]>();
  for (const [name, entry] of entries) {
    const meta = SIGNAL_METADATA[name];
    const category = meta?.category ?? "Other";
    const row: SignalRow = { name, label: meta?.label ?? humanizeSignalName(name), value: entry.value, display: formatSignalValue(name, entry.value) };
    if (!groups.has(category)) groups.set(category, []);
    groups.get(category)!.push(row);
  }

  const CATEGORY_ORDER = ["Maintainability", "Architecture", "Security", "Testing", "Documentation", "Performance", "Reliability", "AI Review", "Other"];
  return CATEGORY_ORDER.filter((c) => groups.has(c)).map((category) => ({
    category,
    rows: groups.get(category)!.sort((a, b) => a.label.localeCompare(b.label)),
  }));
});

// Each signal-breakdown category is independently collapsible - open by
// default so existing behavior (everything visible) doesn't regress; a
// category not yet in this set just falls back to "open" via the `?? true`
// check at the call site below, rather than needing to be pre-populated
// whenever groupedSignalRows changes.
const openSignalGroups = reactive<Record<string, boolean>>({});
function toggleSignalGroup(category: string) {
  openSignalGroups[category] = !(openSignalGroups[category] ?? true);
}

function scoreColor(score: number) {
  const interpretation = interpretScore(score);
  if (interpretation === "Excellent" || interpretation === "Good") return "text-primary";
  if (interpretation === "Fair") return "text-tertiary";
  return "text-error";
}

// SVG radial gauge: circumference of r=50 circle = 2*pi*50.
const GAUGE_CIRCUMFERENCE = 314.159;
const gaugeOffset = computed(() => {
  const score = evaluation.value?.score ?? 0;
  return GAUGE_CIRCUMFERENCE * (1 - Math.min(Math.max(score, 0), 100) / 100);
});
const totalContributionString = computed(() => {
  if (!evaluation.value) return "";
  return COMPONENT_ROWS.map((c) => (evaluation.value!.breakdown[c.key]?.contribution ?? 0).toFixed(1)).join(" + ");
});

// Flattens each vulnerable dependency's advisories into one row per
// (package, advisory) pair, matching StaticAnalysisReport.vue's workspace
// table so a dependency CVE reads the same whether it came from a full
// submission or a pasted snippet.
const dependencyVulnRows = computed(() =>
  (security.value?.dependencyVulnerabilities ?? []).flatMap((dep) =>
    dep.vulnerabilities.map((v) => ({ package: dep.package, version: dep.version, ecosystem: dep.ecosystem, ...v }))
  )
);

function severityBadgeClass(severity: string) {
  const s = severity.toUpperCase();
  if (s.includes("CRIT") || s.includes("HIGH")) return "bg-error text-on-error";
  if (s.includes("MED") || s.includes("MOD")) return "bg-tertiary text-on-tertiary";
  return "bg-surface-container text-secondary";
}

async function load() {
  loading.value = true;
  try {
    const id = route.params.id as string;
    analysis.value = await request<AnalysisDetailDTO>(`/analyses/${id}`);
    try {
      evaluation.value = await request<EvaluationDTO>(`/evaluations/${id}`);
    } catch {
      evaluation.value = null;
    }
  } catch {
    notFound.value = true;
  } finally {
    loading.value = false;
  }
}

async function loadWeightProfiles() {
  try {
    weightProfiles.value = await request<WeightProfileDTO[]>("/weight-profiles");
    const current = weightProfiles.value.find((p) => p.isDefault) ?? weightProfiles.value[0];
    if (current) selectedProfileId.value = current.id;
  } catch {
    weightProfiles.value = [];
  }
}

async function reEvaluate() {
  if (!analysis.value || !selectedProfileId.value) return;
  evaluating.value = true;
  evaluateError.value = "";
  try {
    evaluation.value = await request<EvaluationDTO>("/evaluations", {
      method: "POST",
      body: { analysisId: analysis.value.id, weightProfileId: selectedProfileId.value },
    });
  } catch (err) {
    evaluateError.value = err instanceof Error ? err.message : "Failed to re-evaluate";
  } finally {
    evaluating.value = false;
  }
}

async function exportPdf() {
  if (!reportRef.value || !analysis.value) return;
  exporting.value = true;
  try {
    const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas"), import("jspdf")]);

    // Match whatever theme is actually active (light or dark) instead of a
    // hardcoded dark background, so the export doesn't render the wrong
    // colors when the reader is in light mode. The browser resolves the
    // element's CSS-variable-driven background to a concrete color here,
    // regardless of the underlying variable name.
    const resolvedBg = getComputedStyle(reportRef.value).backgroundColor;
    const bg = resolvedBg && resolvedBg !== "rgba(0, 0, 0, 0)" ? resolvedBg : "#ffffff";
    const canvas = await html2canvas(reportRef.value, { backgroundColor: bg, scale: 2, useCORS: true });

    const pdf = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const margin = 32;
    const contentWidth = pageWidth - margin * 2;
    const contentHeight = pageHeight - margin * 2;
    const headerHeight = 54;

    pdf.setFontSize(16);
    pdf.setTextColor(20, 20, 20);
    pdf.text("ECQS Analysis Report", margin, margin + 6);
    pdf.setFontSize(9);
    pdf.setTextColor(110, 110, 110);
    pdf.text(`Submission ${analysis.value.submissionId}`, margin, margin + 22);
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

    pdf.save(`ecqs-report-${analysis.value.id}.pdf`);
  } finally {
    exporting.value = false;
  }
}

onMounted(() => {
  load();
  loadWeightProfiles();
});
</script>

<template>
  <div class="max-w-[1200px] mx-auto space-y-6 pb-12">
    <div v-if="loading" class="text-body-sm text-on-surface-variant">Loading…</div>
    <div v-else-if="notFound" class="text-body-sm text-error">Analysis not found.</div>
    <template v-else-if="analysis">
      <AppBreadcrumbs :items="breadcrumbItems" />
      <div class="flex items-center justify-between">
        <div>
          <h1 class="font-display text-display text-on-surface">Analysis Results</h1>
          <p class="text-on-surface-variant font-body-md mt-1 flex items-center gap-1.5">
            Submission <code class="font-code-sm text-code-sm text-on-surface">{{ analysis.submissionId }}</code>
            <button
              class="p-1 rounded hover:bg-surface-container-high transition-colors flex items-center"
              :title="submissionIdCopied ? 'Copied!' : 'Copy submission ID'"
              @click="copySubmissionId"
            >
              <span class="material-symbols-outlined text-[16px]" :class="submissionIdCopied ? 'text-primary' : 'text-on-surface-variant'">
                {{ submissionIdCopied ? "check" : "content_copy" }}
              </span>
            </button>
          </p>
        </div>
        <div class="flex gap-3">
          <NuxtLink
            :to="`/analyses/${analysis.id}/compare`"
            class="bg-surface-container-lowest border border-outline-variant px-4 py-2 rounded-lg text-body-md font-medium hover:bg-surface-container-high transition-colors flex items-center gap-2 text-on-surface"
          >
            <span class="material-symbols-outlined text-sm">compare_arrows</span> Compare
          </NuxtLink>
          <NuxtLink
            :to="`/analyses/${analysis.id}/refactor`"
            class="bg-surface-container-lowest border border-outline-variant px-4 py-2 rounded-lg text-body-md font-medium hover:bg-surface-container-high transition-colors flex items-center gap-2 text-on-surface"
          >
            <span class="material-symbols-outlined text-sm">auto_fix_high</span> Refactor
          </NuxtLink>
          <NuxtLink
            :to="`/analyses/${analysis.id}/report`"
            class="bg-surface-container-lowest border border-outline-variant px-4 py-2 rounded-lg text-body-md font-medium hover:bg-surface-container-high transition-colors flex items-center gap-2 text-on-surface"
          >
            <span class="material-symbols-outlined text-sm">description</span> Diagnostic Report
          </NuxtLink>
          <button
            :disabled="exporting"
            class="bg-primary text-on-primary px-4 py-2 rounded-lg text-body-md font-medium hover:bg-primary-container transition-colors flex items-center gap-2 disabled:opacity-60"
            @click="exportPdf"
          >
            <span class="material-symbols-outlined text-sm">picture_as_pdf</span> {{ exporting ? "Exporting…" : "Export Report" }}
          </button>
        </div>
      </div>

      <div v-if="weightProfiles.length > 0" class="bg-surface-container-lowest border border-outline-variant rounded-xl p-4 flex flex-col gap-3">
        <div class="flex items-center gap-3">
          <span class="text-label-caps font-label-caps text-on-surface-variant uppercase">Weight Profile</span>
          <select v-model="selectedProfileId" class="bg-surface border border-outline-variant rounded px-3 py-1.5 text-body-sm outline-none">
            <option v-for="p in weightProfiles" :key="p.id" :value="p.id">{{ p.name }}</option>
          </select>
          <button
            :disabled="evaluating"
            class="bg-surface-container border border-outline-variant px-3 py-1.5 rounded text-label-caps font-label-caps uppercase tracking-wider hover:bg-surface-container-high transition-colors disabled:opacity-60"
            @click="reEvaluate"
          >
            {{ evaluating ? "Evaluating…" : "Re-evaluate" }}
          </button>
        </div>
        <ErrorTerminal v-if="evaluateError" :message="evaluateError" />
      </div>

      <div ref="reportRef" class="space-y-6 bg-background p-1">
        <div class="grid grid-cols-12 gap-6">
          <div class="col-span-12 lg:col-span-4 bg-surface-container-lowest border border-outline-variant rounded-xl p-6 flex flex-col justify-between">
            <template v-if="evaluation">
              <div class="flex items-center gap-5 justify-center">
                <div class="relative w-28 h-28 shrink-0 flex items-center justify-center">
                  <svg class="w-full h-full -rotate-90" viewBox="0 0 120 120">
                    <circle class="text-surface-container" cx="60" cy="60" fill="none" r="50" stroke="currentColor" stroke-width="10" />
                    <circle
                      :class="scoreColor(evaluation.score)"
                      cx="60"
                      cy="60"
                      fill="none"
                      r="50"
                      stroke="currentColor"
                      :stroke-dasharray="GAUGE_CIRCUMFERENCE"
                      :stroke-dashoffset="gaugeOffset"
                      stroke-linecap="round"
                      stroke-width="10"
                      class="transition-all"
                    />
                  </svg>
                  <div class="absolute flex flex-col items-center">
                    <span class="font-display text-display font-extrabold text-on-surface leading-none">{{ evaluation.score.toFixed(1) }}</span>
                    <span class="font-code-sm text-code-sm text-secondary">/ 100</span>
                  </div>
                </div>
                <div class="flex flex-col gap-1 max-w-[130px]">
                  <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-code-sm text-code-sm font-bold uppercase self-start" :class="badgeClass(interpretScore(evaluation.score))">
                    {{ interpretScore(evaluation.score) }}
                  </span>
                  <span class="font-label-caps text-label-caps uppercase tracking-wider text-secondary">ECQS Composite Rating</span>
                </div>
              </div>
              <div class="bg-surface-container-low rounded-lg p-3 grid grid-cols-2 gap-2 text-[11px] mt-4">
                <div v-for="b in benchmarkRanges" :key="b.label" class="flex items-center gap-1.5">
                  <span class="w-2 h-2 rounded-full shrink-0" :class="dotClass(b.label)" />
                  <span class="text-secondary">{{ b.label }}: <strong class="text-on-surface font-code-sm">{{ b.range }}</strong></span>
                </div>
              </div>
              <div class="grid grid-cols-3 gap-3 mt-4">
                <div>
                  <p class="text-label-caps font-label-caps text-on-surface-variant uppercase">MCI</p>
                  <p class="text-body-md text-on-surface font-medium">{{ evaluation.mci !== null ? evaluation.mci.toFixed(1) : "—" }}</p>
                </div>
                <div>
                  <p class="text-label-caps font-label-caps text-on-surface-variant uppercase">TDRI (hrs)</p>
                  <p class="text-body-md text-on-surface font-medium">{{ evaluation.tdri !== null ? evaluation.tdri.toFixed(1) : "—" }}</p>
                </div>
                <div>
                  <p class="text-label-caps font-label-caps text-on-surface-variant uppercase">PRI</p>
                  <p class="text-body-md text-on-surface font-medium">{{ evaluation.pri !== null ? evaluation.pri.toFixed(1) : "—" }}</p>
                </div>
              </div>
            </template>
            <p v-else class="text-body-sm text-on-surface-variant">Not yet evaluated.</p>
          </div>

          <div class="col-span-12 lg:col-span-8 bg-surface-container-lowest border border-outline-variant rounded-xl p-6">
            <h3 class="font-headline-md text-headline-md text-on-surface mb-4">Capability Dimensions</h3>
            <ClientOnly>
              <CapabilityRadarChart
                v-if="componentScores"
                :maintainability="componentScores.maintainability"
                :architectural-integrity="componentScores.architecturalIntegrity"
                :security="componentScores.security"
                :testing="componentScores.testing"
                :documentation="componentScores.documentation"
                :performance="componentScores.performance"
              />
              <p v-else class="text-body-sm text-on-surface-variant">Not yet evaluated.</p>
            </ClientOnly>
          </div>
        </div>

        <section v-if="evaluation" class="bg-surface-container-lowest border border-outline-variant rounded-xl overflow-hidden shadow-sm">
          <div class="px-6 py-4 border-b border-outline-variant bg-surface-container-low">
            <h3 class="font-headline-md text-headline-md text-on-surface">Component Scores</h3>
          </div>
          <table class="w-full text-left border-collapse">
            <thead class="bg-surface-container-high">
              <tr>
                <th class="p-4 text-label-caps font-label-caps text-on-surface-variant uppercase border-b border-outline-variant">Dimension</th>
                <th class="p-4 text-label-caps font-label-caps text-on-surface-variant uppercase border-b border-outline-variant text-center">Weight</th>
                <th class="p-4 text-label-caps font-label-caps text-on-surface-variant uppercase border-b border-outline-variant">Normalized Score</th>
                <th class="p-4 text-label-caps font-label-caps text-on-surface-variant uppercase border-b border-outline-variant text-center">Benchmark</th>
                <th class="p-4 text-label-caps font-label-caps text-on-surface-variant uppercase border-b border-outline-variant text-right">Weighted Pts</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-outline-variant">
              <tr v-for="c in COMPONENT_ROWS" :key="c.key" class="hover:bg-surface-container-low transition-colors">
                <td class="p-4">
                  <div class="font-semibold text-on-surface">{{ c.label }}</div>
                  <div class="text-[11px] text-secondary">{{ c.description }}</div>
                </td>
                <td class="p-4 text-center text-on-surface-variant font-medium">{{ Math.round((evaluation.breakdown[c.key]?.weight ?? 0) * 100) }}%</td>
                <td class="p-4 min-w-[160px]">
                  <div class="flex items-center gap-3">
                    <div class="w-full bg-surface-container h-2 rounded-full overflow-hidden">
                      <div class="h-full rounded-full" :class="barClass(interpretScore(evaluation.breakdown[c.key]?.value ?? 0))" :style="{ width: `${Math.min(evaluation.breakdown[c.key]?.value ?? 0, 100)}%` }" />
                    </div>
                    <span class="font-code-sm text-code-sm font-semibold text-on-surface w-9 text-right shrink-0">{{ (evaluation.breakdown[c.key]?.value ?? 0).toFixed(1) }}</span>
                  </div>
                </td>
                <td class="p-4 text-center">
                  <span class="px-2 py-0.5 rounded text-[10px] font-code-sm font-semibold" :class="badgeClass(interpretScore(evaluation.breakdown[c.key]?.value ?? 0))">
                    {{ interpretScore(evaluation.breakdown[c.key]?.value ?? 0) }}
                  </span>
                </td>
                <td class="p-4 text-right font-code-md text-code-md font-bold text-on-surface">{{ (evaluation.breakdown[c.key]?.contribution ?? 0).toFixed(2) }}</td>
              </tr>
            </tbody>
          </table>
          <div class="m-4 bg-surface-container-low rounded-lg p-3 flex flex-wrap items-center justify-between gap-2">
            <div class="font-code-sm text-code-sm text-secondary">Total Net ECQS: <span class="font-bold text-on-surface">{{ totalContributionString }}</span></div>
            <div class="font-code-md text-code-md font-bold text-on-surface">= <span :class="scoreColor(evaluation.score)">{{ evaluation.score.toFixed(2) }} / 100</span></div>
          </div>
        </section>

        <section v-if="security" class="bg-surface-container-lowest border border-outline-variant rounded-xl overflow-hidden shadow-sm">
          <div class="px-6 py-4 border-b border-outline-variant bg-surface-container-low">
            <h3 class="font-headline-md text-headline-md text-on-surface">Vulnerability Analysis</h3>
          </div>
          <div class="p-6 space-y-6">
            <div>
              <h4 class="text-label-caps font-label-caps text-error uppercase mb-2">OWASP Findings</h4>
              <div v-if="security.owaspFindings?.length" class="overflow-x-auto rounded-xl bg-surface-container-low">
                <table class="w-full text-left border-collapse font-body-sm text-body-sm">
                  <thead>
                    <tr class="bg-surface-container text-secondary font-label-caps text-label-caps uppercase tracking-wider">
                      <th class="p-3 pl-4">Location</th>
                      <th class="p-3">Category</th>
                      <th class="p-3">Finding</th>
                      <th class="p-3 pr-4">Severity</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-outline-variant text-on-surface">
                    <tr v-for="(f, i) in security.owaspFindings" :key="i" class="hover:bg-surface-container-highest/50 transition-colors">
                      <td class="p-3 pl-4 font-code-md text-code-md font-semibold text-primary">{{ f.file }}:{{ f.line }}</td>
                      <td class="p-3"><span class="px-2 py-0.5 rounded bg-surface-container font-code-sm text-[11px]">{{ f.cweId }}</span></td>
                      <td class="p-3 font-code-sm text-code-sm">
                        {{ f.owaspCategory }}
                        <span class="block text-secondary text-[11px] font-body-sm">{{ f.remediationHint }}</span>
                      </td>
                      <td class="p-3 pr-4"><span class="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-error text-on-error">Critical</span></td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div v-else class="flex flex-col items-center justify-center py-6 text-center">
                <div class="w-10 h-10 rounded-full bg-secondary-container flex items-center justify-center mb-1.5">
                  <span class="material-symbols-outlined text-[20px] text-primary">check_circle</span>
                </div>
                <p class="text-body-sm text-on-surface-variant">No OWASP pattern findings.</p>
              </div>
            </div>
            <div>
              <h4 class="text-label-caps font-label-caps text-error uppercase mb-2">Dependency Vulnerabilities</h4>
              <div v-if="dependencyVulnRows.length" class="overflow-x-auto rounded-xl bg-surface-container-low">
                <table class="w-full text-left border-collapse font-body-sm text-body-sm">
                  <thead>
                    <tr class="bg-surface-container text-secondary font-label-caps text-label-caps uppercase tracking-wider">
                      <th class="p-3 pl-4">Location</th>
                      <th class="p-3">Category</th>
                      <th class="p-3">Finding</th>
                      <th class="p-3 pr-4">Severity</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-outline-variant text-on-surface">
                    <tr v-for="(v, i) in dependencyVulnRows" :key="i" class="hover:bg-surface-container-highest/50 transition-colors">
                      <td class="p-3 pl-4 font-code-md text-code-md font-semibold text-primary">{{ v.package }}@{{ v.version }}</td>
                      <td class="p-3"><span class="px-2 py-0.5 rounded bg-surface-container font-code-sm text-[11px]">{{ v.ecosystem }}</span></td>
                      <td class="p-3 font-code-sm text-code-sm">
                        {{ v.id }}
                        <span class="block text-secondary text-[11px] font-body-sm">{{ v.summary }}</span>
                      </td>
                      <td class="p-3 pr-4"><span class="px-2 py-0.5 rounded text-[10px] font-bold uppercase" :class="severityBadgeClass(v.severity)">{{ v.severity }}</span></td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <div v-else class="flex flex-col items-center justify-center py-6 text-center">
                <div class="w-10 h-10 rounded-full bg-secondary-container flex items-center justify-center mb-1.5">
                  <span class="material-symbols-outlined text-[20px] text-primary">check_circle</span>
                </div>
                <p class="text-body-sm text-on-surface-variant">No known dependency CVEs found via OSV.dev.</p>
              </div>
            </div>
          </div>
        </section>

        <section class="bg-surface-container-lowest border border-outline-variant rounded-xl p-6">
          <h3 class="font-headline-md text-headline-md text-on-surface mb-4">AI Code Review</h3>
          <template v-if="aiReview && !aiReview.error">
            <p class="text-body-md text-on-surface-variant italic mb-4">{{ aiReview.summary }}</p>
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <h4 class="text-label-caps font-label-caps text-primary uppercase mb-2">Strengths</h4>
                <ul class="space-y-1">
                  <li v-for="(s, i) in aiReview.strengths" :key="i" class="text-body-sm text-on-surface-variant flex gap-2">
                    <span class="material-symbols-outlined text-[16px] text-primary">check_circle</span>{{ s }}
                  </li>
                </ul>
              </div>
              <div>
                <h4 class="text-label-caps font-label-caps text-error uppercase mb-2">Concerns</h4>
                <ul class="space-y-1">
                  <li v-for="(c, i) in aiReview.concerns" :key="i" class="text-body-sm text-on-surface-variant flex gap-2">
                    <span class="material-symbols-outlined text-[16px] text-error">warning</span>{{ c }}
                  </li>
                </ul>
              </div>
            </div>
          </template>
          <template v-else-if="aiReview?.error">
            <div class="flex items-start gap-3 text-body-sm text-on-surface-variant bg-surface-container-low border border-outline-variant rounded-lg p-4">
              <span class="material-symbols-outlined text-error text-[20px] mt-0.5">error</span>
              <span>{{ friendlyAiErrorMessage(aiReview.error) }}</span>
            </div>
            <details class="mt-3">
              <summary class="text-label-caps font-label-caps text-on-surface-variant uppercase cursor-pointer select-none">Technical details</summary>
              <ErrorTerminal class="mt-2" :message="aiReview.error" />
            </details>
          </template>
          <p v-else class="text-body-sm text-on-surface-variant">AI review not available.</p>
        </section>

        <section v-if="groupedSignalRows.length > 0" class="bg-surface-container-lowest border border-outline-variant rounded-xl overflow-hidden shadow-sm">
          <div class="px-6 py-4 border-b border-outline-variant bg-surface-container-low">
            <h3 class="font-headline-md text-headline-md text-on-surface">Detailed Signal Breakdown</h3>
          </div>
          <div class="flex flex-col">
            <div v-for="group in groupedSignalRows" :key="group.category" class="border-b border-outline-variant last:border-b-0">
              <button
                class="w-full px-4 py-2 flex items-center justify-between hover:bg-surface-container-high transition-colors"
                @click="toggleSignalGroup(group.category)"
              >
                <span class="text-label-caps font-label-caps text-primary uppercase tracking-wider">{{ group.category }}</span>
                <span class="material-symbols-outlined text-[16px] text-on-surface-variant">{{ (openSignalGroups[group.category] ?? true) ? "expand_less" : "expand_more" }}</span>
              </button>
              <div v-if="openSignalGroups[group.category] ?? true" class="p-4 pt-0 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                <div v-for="row in group.rows" :key="row.name" class="p-3 rounded-lg bg-surface-container-low flex flex-col gap-1">
                  <span class="font-label-caps text-[10px] text-secondary uppercase font-semibold">{{ row.label }}</span>
                  <span class="font-headline-md text-headline-md font-bold text-on-surface font-code-md">{{ row.display }}</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section v-if="dynamicResult" class="bg-surface-container-lowest border border-outline-variant rounded-xl overflow-hidden shadow-sm">
          <div class="px-6 py-4 border-b border-outline-variant bg-surface-container-low flex items-center justify-between">
            <h3 class="font-headline-md text-headline-md text-on-surface">Dynamic Test Output</h3>
            <span class="text-code-xs font-code-xs text-on-surface-variant">exit {{ dynamicResult.exitCode }} · {{ dynamicResult.durationMs }}ms</span>
          </div>
          <div class="p-4">
            <ErrorTerminal :message="dynamicResult.output" label="Output" />
          </div>
        </section>
      </div>
    </template>
  </div>
</template>
