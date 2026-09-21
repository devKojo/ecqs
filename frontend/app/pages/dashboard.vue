<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });
useHead({ title: "Enterprise Dashboard | ECQS" });

interface ProjectDTO {
  id: string;
  name: string;
  ownerId: string;
  createdAt: string;
}

interface SubmissionDTO {
  id: string;
  projectId: string;
  sourceUrl: string;
  createdAt: string;
  analysisId: string | null;
  status: string | null;
}

interface HistoryRow {
  date: string;
  projectName: string;
  status: string;
  score: number | null;
  analysisId: string | null;
}

interface WorkspaceRunSummaryDTO {
  id: string;
  kind: "static" | "dynamic" | "compare" | "refactor";
  sourceAFilename: string;
  sourceBFilename: string | null;
  createdAt: string;
}

interface CombinedRow {
  date: string;
  type: "Repo Analysis" | "Static Analysis" | "Dynamic Analysis" | "Comparison" | "Refactor Suggestion";
  label: string;
  status: string | null;
  score: number | null;
  viewTo: string | null;
}

const WORKSPACE_KIND_TYPE: Record<WorkspaceRunSummaryDTO["kind"], CombinedRow["type"]> = {
  static: "Static Analysis",
  dynamic: "Dynamic Analysis",
  compare: "Comparison",
  refactor: "Refactor Suggestion",
};

const auth = useAuthStore();
const { request } = useApi();

const loading = ref(true);
const projects = ref<ProjectDTO[]>([]);
const rows = ref<HistoryRow[]>([]);
const workspaceRuns = ref<WorkspaceRunSummaryDTO[]>([]);

const totalAnalyses = computed(() => rows.value.length);
const totalWorkspaceRuns = computed(() => workspaceRuns.value.length);
const completedAnalyses = computed(() => rows.value.filter((r) => r.status === "COMPLETED").length);
const avgScore = computed(() => {
  const scored = rows.value.filter((r): r is HistoryRow & { score: number } => r.score !== null);
  if (scored.length === 0) return null;
  return scored.reduce((sum, r) => sum + r.score, 0) / scored.length;
});

const combinedRows = computed<CombinedRow[]>(() => {
  const repoRows: CombinedRow[] = rows.value.map((r) => ({
    date: r.date,
    type: "Repo Analysis",
    label: r.projectName,
    status: r.status,
    score: r.score,
    viewTo: r.analysisId ? `/analyses/${r.analysisId}/results` : null,
  }));

  const workspaceRows: CombinedRow[] = workspaceRuns.value.map((r) => ({
    date: r.createdAt,
    type: WORKSPACE_KIND_TYPE[r.kind],
    label: r.sourceBFilename ? `${r.sourceAFilename} · ${r.sourceBFilename}` : r.sourceAFilename,
    status: null,
    score: null,
    viewTo: `/workspace/history/${r.id}`,
  }));

  return [...repoRows, ...workspaceRows].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
});

function statusBadgeClass(status: string) {
  switch (status) {
    case "COMPLETED":
      return "border-primary-container bg-primary-container/10 text-primary";
    case "FAILED":
      return "border-error text-error bg-error/10";
    default:
      return "border-secondary-container bg-secondary-container/10 text-secondary";
  }
}

function scoreColorClass(score: number | null) {
  if (score === null) return "text-on-surface-variant";
  if (score >= 75) return "text-[#a3e635]";
  if (score >= 50) return "text-[#fbbf24]";
  return "text-error";
}

async function load() {
  loading.value = true;
  try {
    const [, workspaceHistory] = await Promise.all([
      (async () => {
        projects.value = await request<ProjectDTO[]>("/projects", { query: { ownerId: auth.user?.id } });

        const submissionLists = await Promise.all(
          projects.value.map((p) => request<SubmissionDTO[]>("/submissions", { query: { projectId: p.id } }))
        );

        const allSubmissions = submissionLists.flat();

        const scores = await Promise.all(
          allSubmissions.map(async (s) => {
            if (!s.analysisId || s.status !== "COMPLETED") return null;
            try {
              const evaluation = await request<{ score: number }>(`/evaluations/${s.analysisId}`);
              return evaluation.score;
            } catch {
              return null;
            }
          })
        );

        rows.value = allSubmissions
          .map((s, i) => ({
            date: s.createdAt,
            projectName: projects.value.find((p) => p.id === s.projectId)?.name ?? "Unknown",
            status: s.status ?? "UNKNOWN",
            score: scores[i] ?? null,
            analysisId: s.analysisId,
          }))
          .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      })(),
      request<WorkspaceRunSummaryDTO[]>("/workspace-history", { query: { limit: 50 } }).catch(() => []),
    ]);

    workspaceRuns.value = workspaceHistory;
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div>
  <div class="mb-lg flex justify-between items-end">
    <div>
      <h1 class="font-display-lg text-display-lg text-on-surface mb-2">Enterprise Dashboard</h1>
      <p class="text-body-sm text-on-surface-variant">Real-time code quality metrics and analysis history.</p>
    </div>
  </div>

  <div class="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-md mb-lg">
    <div class="bg-surface-container border border-outline-variant p-md rounded hover:border-outline transition-colors">
      <div class="flex justify-between items-start mb-sm">
        <h3 class="text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider">Repo Analyses</h3>
        <span class="material-symbols-outlined text-outline-variant text-[18px]">analytics</span>
      </div>
      <p class="text-display-lg font-display-lg text-on-surface">{{ totalAnalyses }}</p>
    </div>
    <div class="bg-surface-container border border-outline-variant p-md rounded hover:border-outline transition-colors">
      <div class="flex justify-between items-start mb-sm">
        <h3 class="text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider">Workspace Runs</h3>
        <span class="material-symbols-outlined text-outline-variant text-[18px]">terminal</span>
      </div>
      <p class="text-display-lg font-display-lg text-on-surface">{{ totalWorkspaceRuns }}</p>
    </div>
    <div class="bg-surface-container border border-outline-variant p-md rounded hover:border-outline transition-colors">
      <div class="flex justify-between items-start mb-sm">
        <h3 class="text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider">Saved Projects</h3>
        <span class="material-symbols-outlined text-outline-variant text-[18px]">folder_shared</span>
      </div>
      <p class="text-display-lg font-display-lg text-on-surface">{{ projects.length }}</p>
    </div>
    <div class="bg-surface-container border border-outline-variant p-md rounded hover:border-outline transition-colors">
      <div class="flex justify-between items-start mb-sm">
        <h3 class="text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider">Completed</h3>
        <span class="material-symbols-outlined text-outline-variant text-[18px]">task_alt</span>
      </div>
      <p class="text-display-lg font-display-lg text-on-surface">{{ completedAnalyses }}</p>
    </div>
    <div class="bg-surface-container border border-outline-variant p-md rounded hover:border-outline transition-colors">
      <div class="flex justify-between items-start mb-sm">
        <h3 class="text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider">Avg ECQS Score</h3>
        <span class="material-symbols-outlined text-outline-variant text-[18px]">speed</span>
      </div>
      <p class="text-display-lg font-display-lg text-on-surface">{{ avgScore !== null ? avgScore.toFixed(1) : "—" }}</p>
    </div>
  </div>

  <div class="grid grid-cols-1 lg:grid-cols-3 gap-md mb-lg">
    <div class="lg:col-span-2 bg-surface-container border border-outline-variant rounded flex flex-col">
      <div class="px-md py-sm border-b border-outline-variant flex justify-between items-center bg-surface-container-highest rounded-t">
        <h2 class="font-headline-md text-headline-md text-on-surface">All Activity</h2>
        <NuxtLink to="/workspace/history" class="text-label-caps font-label-caps text-primary hover:underline">Workspace History →</NuxtLink>
      </div>
      <div class="overflow-x-auto flex-1 max-h-[28rem] overflow-y-auto">
        <table class="w-full text-left border-collapse">
          <thead>
            <tr class="border-b border-outline-variant bg-surface-container-low">
              <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant w-32">Date</th>
              <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant w-40">Type</th>
              <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant">Source</th>
              <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant w-32">Status</th>
              <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant w-24 text-right">Score</th>
              <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant w-24 text-right">Actions</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-outline-variant bg-surface">
            <tr v-if="loading">
              <td colspan="6" class="px-md py-6 text-center text-body-sm text-on-surface-variant">Loading…</td>
            </tr>
            <tr v-else-if="combinedRows.length === 0">
              <td colspan="6" class="px-md py-6 text-center text-body-sm text-on-surface-variant">
                No activity yet. <NuxtLink to="/submissions/new" class="text-primary hover:underline">Submit an analysis</NuxtLink>
                or <NuxtLink to="/workspace/compare" class="text-primary hover:underline">use the Workspace</NuxtLink>.
              </td>
            </tr>
            <tr v-for="(row, i) in combinedRows" :key="`${row.type}-${row.viewTo}-${i}`" class="hover:bg-surface-container transition-colors group">
              <td class="px-md py-3 text-code-xs font-code-xs text-on-surface-variant">{{ new Date(row.date).toLocaleDateString() }}</td>
              <td class="px-md py-3 text-body-sm text-on-surface-variant">{{ row.type }}</td>
              <td class="px-md py-3 font-medium text-on-surface text-body-sm">{{ row.label }}</td>
              <td class="px-md py-3">
                <span v-if="row.status" class="inline-flex items-center px-1.5 py-0.5 border text-[10px] font-bold uppercase rounded" :class="statusBadgeClass(row.status)">{{ row.status }}</span>
                <span v-else class="text-on-surface-variant">—</span>
              </td>
              <td class="px-md py-3 font-code-xs text-code-xs text-right" :class="scoreColorClass(row.score)">{{ row.score !== null ? row.score.toFixed(1) : "—" }}</td>
              <td class="px-md py-3 text-right">
                <div class="flex gap-3 justify-end opacity-0 group-hover:opacity-100 transition-opacity">
                  <NuxtLink v-if="row.viewTo" :to="row.viewTo" class="text-primary hover:text-primary-fixed text-label-caps font-label-caps">View</NuxtLink>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="flex flex-col gap-md">
      <div class="bg-surface-container border border-outline-variant rounded p-md flex-1">
        <div class="flex justify-between items-start mb-4">
          <div>
            <h2 class="font-headline-md text-headline-md mb-1 text-on-surface">Score Trends</h2>
            <p class="text-label-caps font-label-caps text-on-surface-variant uppercase tracking-widest">Illustrative</p>
          </div>
        </div>
        <div class="h-32 w-full relative mb-4">
          <svg class="w-full h-full overflow-visible" viewBox="0 0 400 150">
            <defs>
              <linearGradient id="chartGradientDark" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stop-color="#c3c0ff" stop-opacity="0.15" />
                <stop offset="100%" stop-color="#c3c0ff" stop-opacity="0" />
              </linearGradient>
            </defs>
            <line stroke="#464555" stroke-dasharray="2 4" x1="0" x2="400" y1="130" y2="130" />
            <line stroke="#464555" stroke-dasharray="2 4" x1="0" x2="400" y1="90" y2="90" />
            <line stroke="#464555" stroke-dasharray="2 4" x1="0" x2="400" y1="50" y2="50" />
            <line stroke="#464555" stroke-dasharray="2 4" x1="0" x2="400" y1="10" y2="10" />
            <path d="M0,130 L50,110 L100,120 L150,80 L200,85 L250,60 L300,55 L350,40 L400,30 L400,150 L0,150 Z" fill="url(#chartGradientDark)" />
            <path d="M0,130 L50,110 L100,120 L150,80 L200,85 L250,60 L300,55 L350,40 L400,30" fill="none" stroke="#c3c0ff" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" />
          </svg>
        </div>
        <p class="text-body-sm text-on-surface-variant">Historical score trends require a metrics time-series, not yet tracked per project.</p>
      </div>
    </div>
  </div>

  <footer class="mt-8 w-full py-4 flex justify-between items-center border-t border-outline-variant">
    <div class="flex items-center gap-4">
      <span class="font-label-caps text-label-caps text-outline-variant tracking-widest uppercase">ECQS Enterprise</span>
      <span class="text-body-sm text-on-surface-variant">© 2026. All rights reserved.</span>
    </div>
  </footer>
  </div>
</template>
