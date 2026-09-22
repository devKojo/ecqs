<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });
useHead({ title: "Workspace Run | ECQS" });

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
interface EcqsReport {
  score: number;
  interpretation: string;
  methodology: EcqsMethodology;
  breakdown: Record<string, EcqsBreakdownEntry>;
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
  ecqs: EcqsReport;
}
interface WorkspaceRunSource {
  filename: string;
  language: string;
  code: string;
}
interface DynamicRunResult {
  supported: boolean;
  exitCode: number | null;
  output: string;
  durationMs: number;
  timedOut: boolean;
  supportedLanguages: string[];
}
interface RefactorRunResult {
  issue: string;
  explanation: string;
  before: string;
  after: string;
}
interface CompareRunResult {
  winner: "A" | "B" | "tie";
  summary: string;
  differences: string[];
  refactorQuality: { A: EcqsReport; B: EcqsReport };
  staticRunId: { A: string | null; B: string | null };
}
interface WorkspaceRunDTO {
  id: string;
  kind: "static" | "dynamic" | "compare" | "refactor";
  sourceA: WorkspaceRunSource;
  sourceB: WorkspaceRunSource | null;
  result: unknown;
  createdAt: string;
}

const route = useRoute();
const { request } = useApi();

const run = ref<WorkspaceRunDTO | null>(null);
const loading = ref(true);
const notFound = ref(false);
const contentRef = ref<HTMLElement | null>(null);
const exportingPdf = ref(false);
const deleting = ref(false);
const confirmingDelete = ref(false);
const deleteError = ref("");

const COMPONENT_ROWS: { key: string; label: string }[] = [
  { key: "maintainability", label: "Maintainability" },
  { key: "architecturalIntegrity", label: "Architectural Integrity" },
  { key: "security", label: "Security" },
  { key: "testing", label: "Testing" },
  { key: "documentation", label: "Documentation" },
  { key: "performance", label: "Performance" },
];

function interpretationColor(interpretation: string) {
  if (interpretation === "Excellent" || interpretation === "Good") return "text-primary";
  if (interpretation === "Fair") return "text-tertiary";
  return "text-error";
}

const staticResult = computed(() => (run.value?.kind === "static" ? (run.value.result as StaticResult) : null));
const dynamicResult = computed(() => (run.value?.kind === "dynamic" ? (run.value.result as DynamicRunResult) : null));
const refactorResult = computed(() => (run.value?.kind === "refactor" ? (run.value.result as RefactorRunResult) : null));
const compareResult = computed(() => (run.value?.kind === "compare" ? (run.value.result as CompareRunResult) : null));

const sectionOpen = reactive({ breakdown: true, methodology: false, summary: true, security: true, eslint: true });

async function load() {
  loading.value = true;
  try {
    run.value = await request<WorkspaceRunDTO>(`/workspace-history/${route.params.id as string}`);
  } catch {
    notFound.value = true;
  } finally {
    loading.value = false;
  }
}
onMounted(load);

async function exportPdf() {
  const el = contentRef.value;
  if (!el || !run.value) return;
  exportingPdf.value = true;
  Object.assign(sectionOpen, { breakdown: true, methodology: true, summary: true, security: true, eslint: true });
  await nextTick();
  try {
    await exportElementToPdf({
      el,
      filename: `ecqs-workspace-run-${run.value.id}.pdf`,
      title: "ECQS Workspace Run",
      subtitleLines: [`Kind: ${run.value.kind}`, `Generated ${new Date().toLocaleString()}`],
    });
  } finally {
    exportingPdf.value = false;
  }
}

async function deleteRun() {
  if (!run.value) return;
  deleting.value = true;
  deleteError.value = "";
  try {
    await request(`/workspace-history/${run.value.id}`, { method: "DELETE" });
    await navigateTo("/workspace/history");
  } catch (err) {
    deleteError.value = err instanceof Error ? err.message : "Failed to delete workspace run";
    deleting.value = false;
  }
}
</script>

<template>
  <div class="max-w-[900px] mx-auto space-y-6">
    <div class="flex items-start justify-between gap-4">
      <NuxtLink to="/workspace/history" class="text-primary hover:underline text-body-sm flex items-center gap-1">
        <span class="material-symbols-outlined text-[16px]">arrow_back</span>
        Back to History
      </NuxtLink>
      <div v-if="run" class="flex items-center gap-2">
        <button
          :disabled="exportingPdf"
          class="px-3 py-1.5 rounded bg-primary text-on-primary hover:bg-primary-container transition-colors flex items-center gap-1.5 text-body-sm font-medium disabled:opacity-60"
          @click="exportPdf"
        >
          <span class="material-symbols-outlined text-[16px]">picture_as_pdf</span>
          {{ exportingPdf ? "Exporting…" : "Export PDF" }}
        </button>
        <template v-if="confirmingDelete">
          <span class="text-body-sm text-on-surface-variant">Delete this run?</span>
          <button
            :disabled="deleting"
            class="px-3 py-1.5 rounded border border-error text-error hover:bg-error/10 transition-colors text-body-sm font-medium disabled:opacity-60"
            @click="deleteRun"
          >
            {{ deleting ? "Deleting…" : "Confirm" }}
          </button>
          <button class="px-3 py-1.5 rounded border border-outline-variant text-on-surface-variant hover:bg-surface-container-high transition-colors text-body-sm font-medium" @click="confirmingDelete = false">
            Cancel
          </button>
        </template>
        <button
          v-else
          class="px-3 py-1.5 rounded border border-error text-error hover:bg-error/10 transition-colors flex items-center gap-1.5 text-body-sm font-medium"
          @click="confirmingDelete = true"
        >
          <span class="material-symbols-outlined text-[16px]">delete</span>
          Delete
        </button>
      </div>
    </div>
    <p v-if="deleteError" class="text-body-sm text-error">{{ deleteError }}</p>

    <div v-if="loading" class="text-body-sm text-on-surface-variant">Loading…</div>
    <div v-else-if="notFound" class="text-body-sm text-error">Workspace run not found.</div>

    <div v-else-if="run" ref="contentRef" class="space-y-4">
      <div>
        <h1 class="font-display-lg text-display-lg text-on-surface mb-1">
          {{ { static: "Static Analysis", dynamic: "Dynamic Analysis", compare: "Comparison", refactor: "Refactor Suggestion" }[run.kind] }}
        </h1>
        <p class="text-body-sm text-on-surface-variant">
          {{ run.sourceA.filename }}<span v-if="run.sourceB"> · {{ run.sourceB.filename }}</span>
          — {{ new Date(run.createdAt).toLocaleString() }}
        </p>
      </div>

      <StaticAnalysisReport
        v-if="staticResult"
        :result="staticResult"
        :section-open="sectionOpen"
        @toggle-section="(key) => (sectionOpen[key] = !sectionOpen[key])"
      />

      <div v-else-if="dynamicResult" class="bg-surface-container border border-outline-variant rounded-lg overflow-hidden">
        <div class="px-4 py-2 bg-surface-container-highest border-b border-outline-variant flex items-center justify-between">
          <span class="font-headline-md text-headline-md text-on-surface">Output</span>
          <span v-if="dynamicResult.supported" class="text-code-xs font-code-xs text-on-surface-variant">
            exit {{ dynamicResult.exitCode }} · {{ dynamicResult.durationMs }}ms
          </span>
        </div>
        <div v-if="!dynamicResult.supported" class="p-4 text-body-sm text-on-surface-variant">
          Dynamic execution supports: {{ dynamicResult.supportedLanguages.join(", ") }}.
        </div>
        <div v-else class="p-4">
          <ErrorTerminal :message="dynamicResult.output" label="Output" />
        </div>
      </div>

      <div v-else-if="refactorResult" class="bg-surface-container border border-outline-variant rounded-lg overflow-hidden">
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
      </div>

      <div v-else-if="compareResult" class="bg-surface-container border border-outline-variant rounded-lg p-6">
        <span class="bg-primary text-on-primary text-label-caps font-label-caps px-3 py-1 rounded-full uppercase tracking-wider">
          Winner: {{ compareResult.winner === "tie" ? "Tie" : `Source ${compareResult.winner}` }}
        </span>
        <p class="text-body-md text-on-surface mt-3 mb-3">{{ compareResult.summary }}</p>
        <ul class="space-y-1 mb-4">
          <li v-for="(d, i) in compareResult.differences" :key="i" class="text-body-sm text-on-surface-variant flex gap-2">
            <span class="material-symbols-outlined text-[16px] text-primary">arrow_right</span>{{ d }}
          </li>
        </ul>

        <div class="border-t border-outline-variant pt-4">
          <h4 class="text-label-caps font-label-caps text-secondary uppercase tracking-wider mb-3">Refactor Quality Score</h4>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div v-for="side in (['A', 'B'] as const)" :key="side" class="bg-surface-container-low rounded-lg p-4">
              <div class="flex items-center justify-between mb-2">
                <span class="text-label-caps font-label-caps text-on-surface-variant uppercase">Source {{ side }}</span>
                <NuxtLink
                  v-if="compareResult.staticRunId[side]"
                  :to="`/workspace/history/${compareResult.staticRunId[side]}`"
                  class="text-body-sm text-primary hover:underline flex items-center gap-0.5"
                >
                  Full report<span class="material-symbols-outlined text-[15px]">open_in_new</span>
                </NuxtLink>
              </div>
              <div class="flex items-baseline gap-2 mb-2">
                <span class="font-headline-md text-headline-md font-bold" :class="interpretationColor(compareResult.refactorQuality[side].interpretation)">
                  {{ compareResult.refactorQuality[side].score.toFixed(1) }}
                </span>
                <span class="text-label-caps font-label-caps uppercase" :class="interpretationColor(compareResult.refactorQuality[side].interpretation)">
                  {{ compareResult.refactorQuality[side].interpretation }}
                </span>
              </div>
              <table class="w-full text-left">
                <tbody class="divide-y divide-outline-variant">
                  <tr v-for="c in COMPONENT_ROWS" :key="c.key">
                    <td class="py-1 text-body-sm text-on-surface-variant">{{ c.label }}</td>
                    <td class="py-1 text-body-sm font-code-sm font-semibold text-on-surface text-right">
                      {{ (compareResult.refactorQuality[side].breakdown[c.key]?.value ?? 0).toFixed(1) }}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>
