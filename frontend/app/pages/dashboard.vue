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

interface WorkspaceAnalyticsDTO {
  totalRuns: number;
  byKind: Record<WorkspaceRunSummaryDTO["kind"], number>;
  scored: number;
  avgScore: number | null;
  bestScore: number | null;
  latestScore: number | null;
  previousScore: number | null;
  // The runs behind those scores, for the "view result" links.
  bestRunId: string | null;
  latestRunId: string | null;
  previousRunId: string | null;
  trend: { id: string; createdAt: string; score: number }[];
  activity: { date: string; count: number }[];
}

const WORKSPACE_KIND_LABEL: Record<WorkspaceRunSummaryDTO["kind"], string> = {
  static: "Static Analysis",
  dynamic: "Dynamic Analysis",
  compare: "Comparison",
  refactor: "Refactor Suggestion",
};

const { request } = useApi();
const featureFlags = useFeatureFlagsStore();

const loading = ref(true);
const projects = ref<ProjectDTO[]>([]);
const rows = ref<HistoryRow[]>([]);
const workspaceRuns = ref<WorkspaceRunSummaryDTO[]>([]);
// The table shows the 10 newest runs; this is how many exist in total.
const workspaceRunsTotal = ref(0);

const totalAnalyses = computed(() => rows.value.length);
// The history list is capped at 50 rows, so the headline count comes from the analytics aggregate.
const totalWorkspaceRuns = computed(() => analytics.value?.totalRuns ?? workspaceRuns.value.length);
const totalActivity = computed(() => (featureFlags.repoAnalysisEnabled ? totalAnalyses.value : 0) + totalWorkspaceRuns.value);
const completedAnalyses = computed(() => rows.value.filter((r) => r.status === "COMPLETED").length);
const avgScore = computed(() => {
  const scored = rows.value.filter((r): r is HistoryRow & { score: number } => r.score !== null);
  if (scored.length === 0) return null;
  return scored.reduce((sum, r) => sum + r.score, 0) / scored.length;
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

// Real ECQS score history, oldest first, for the trend chart below - one
// point per completed+scored repo analysis, across all of the user's
// projects (not per-project, since the dashboard is a cross-project view).
const scoreHistory = computed(() =>
  rows.value
    .filter((r): r is HistoryRow & { score: number } => r.score !== null)
    .map((r) => ({ date: r.date, score: r.score }))
    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
);

const scoreTrendPoints = computed(() =>
  scoreHistory.value.map((p) => ({ label: new Date(p.date).toLocaleDateString(), value: p.score }))
);

// ---- Workspace analytics ---------------------------------------------------------
// Aggregated server-side over every workspace run (not just the latest page of the
// history list), and re-fetched silently so the numbers move as runs happen.
const analytics = ref<WorkspaceAnalyticsDTO | null>(null);

const KIND_ORDER: WorkspaceRunSummaryDTO["kind"][] = ["static", "dynamic", "compare", "refactor"];
const KIND_BAR_CLASS: Record<WorkspaceRunSummaryDTO["kind"], string> = {
  static: "bg-primary",
  dynamic: "bg-secondary",
  compare: "bg-tertiary",
  refactor: "bg-outline",
};

const workspaceTrendPoints = computed(() =>
  (analytics.value?.trend ?? []).map((p) => ({ label: new Date(p.createdAt).toLocaleString(), value: p.score }))
);

const kindBreakdown = computed(() => {
  const counts = analytics.value?.byKind;
  const total = analytics.value?.totalRuns ?? 0;
  return KIND_ORDER.map((kind) => ({
    kind,
    label: WORKSPACE_KIND_LABEL[kind],
    count: counts?.[kind] ?? 0,
    percent: total > 0 ? ((counts?.[kind] ?? 0) / total) * 100 : 0,
  }));
});

const activityMax = computed(() => Math.max(1, ...(analytics.value?.activity ?? []).map((d) => d.count)));

const scoreDelta = computed(() => {
  const a = analytics.value;
  return a && a.latestScore !== null && a.previousScore !== null ? a.latestScore - a.previousScore : null;
});

async function loadRepoAnalyses() {
  // The backend now derives the owner from the authenticated request's
  // token - no query param needed (and one would be ignored if sent).
  projects.value = await request<ProjectDTO[]>("/projects");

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
}

// Fetches the recent-runs table and the aggregate analytics together. Failures
// keep whatever is already on screen rather than blanking the dashboard.
const loadError = ref("");
const toast = useToast();

async function loadWorkspace() {
  let failure: unknown = null;
  const [list, stats] = await Promise.all([
    request<{ items: WorkspaceRunSummaryDTO[]; total: number }>("/workspace-history/page", { query: { page: 1, pageSize: 10 } }).catch((err) => ((failure = err), null)),
    request<WorkspaceAnalyticsDTO>("/workspace-history/analytics").catch((err) => ((failure = err), null)),
  ]);
  if (list) {
    workspaceRuns.value = list.items;
    workspaceRunsTotal.value = list.total;
  }
  if (stats) analytics.value = stats;
  if (list || stats) lastUpdated.value = Date.now();
  if (failure) {
    const message = failure instanceof Error ? failure.message : "Couldn't load the dashboard.";
    // First load with nothing to show: say so instead of presenting zeros. Later refreshes keep the
    // data on screen and just flag that it may be stale.
    if (!list && !stats && lastUpdated.value === null) loadError.value = message;
    else toast.push(`Couldn't refresh the dashboard: ${message}`, { tone: "error" });
  } else {
    loadError.value = "";
  }
}

async function load() {
  loading.value = true;
  try {
    await featureFlags.load();
    await Promise.all([featureFlags.repoAnalysisEnabled ? loadRepoAnalyses() : Promise.resolve(), loadWorkspace()]);
    lastRepoLoad = Date.now();
  } finally {
    loading.value = false;
  }
}

// ---- Live refresh -------------------------------------------------------------------
// The dashboard used to fetch once on load, so it went stale the moment a run finished
// anywhere else (another tab, the workspace). It now re-fetches silently: every
// 30 s while visible, whenever the tab regains focus, and on demand.
const REFRESH_INTERVAL_MS = 30_000;
const TICK_MS = 5_000;
const REPO_REFRESH_MIN_MS = 60_000; // repo analyses cost one request per submission, so refresh them less eagerly

const refreshing = ref(false);
const lastUpdated = ref<number | null>(null);
const now = ref(Date.now());
let lastRepoLoad = 0;
let tickTimer: ReturnType<typeof setInterval> | null = null;

async function refresh(options: { includeRepo?: boolean } = {}) {
  if (refreshing.value || loading.value) return;
  refreshing.value = true;
  try {
    const repoDue = featureFlags.repoAnalysisEnabled && (options.includeRepo || Date.now() - lastRepoLoad > REPO_REFRESH_MIN_MS);
    await Promise.all([loadWorkspace(), repoDue ? loadRepoAnalyses().then(() => (lastRepoLoad = Date.now())).catch(() => undefined) : Promise.resolve()]);
  } finally {
    refreshing.value = false;
  }
}

function onTabVisible() {
  if (document.visibilityState === "visible") refresh();
}

const updatedLabel = computed(() => {
  if (lastUpdated.value === null) return "";
  const seconds = Math.max(0, Math.round((now.value - lastUpdated.value) / 1000));
  if (seconds < 10) return "Updated just now";
  if (seconds < 60) return `Updated ${seconds}s ago`;
  return `Updated ${Math.floor(seconds / 60)}m ago`;
});

onMounted(() => {
  load();
  document.addEventListener("visibilitychange", onTabVisible);
  window.addEventListener("focus", onTabVisible);
  tickTimer = setInterval(() => {
    now.value = Date.now();
    if (document.visibilityState === "visible" && lastUpdated.value !== null && now.value - lastUpdated.value >= REFRESH_INTERVAL_MS) refresh();
  }, TICK_MS);
});

onBeforeUnmount(() => {
  document.removeEventListener("visibilitychange", onTabVisible);
  window.removeEventListener("focus", onTabVisible);
  if (tickTimer) clearInterval(tickTimer);
});

// Toggled on from the Config menu after the initial load skipped it.
watch(
  () => featureFlags.repoAnalysisEnabled,
  (enabled) => {
    if (enabled && featureFlags.loaded && !loading.value) loadRepoAnalyses();
  }
);
</script>

<template>
  <div>
  <div class="mb-lg flex flex-wrap justify-between items-end gap-3">
    <div>
      <h1 class="font-display-lg text-display-lg text-on-surface mb-2">Enterprise Dashboard</h1>
      <p class="text-body-sm text-on-surface-variant">Real-time code quality metrics and analysis history.</p>
    </div>
    <div class="flex items-center gap-2 text-body-sm text-on-surface-variant">
      <span v-if="updatedLabel" aria-live="polite">{{ updatedLabel }}</span>
      <button
        type="button"
        class="flex items-center rounded-lg border border-outline-variant p-1.5 transition-colors hover:bg-surface-container-high disabled:opacity-60"
        :disabled="refreshing"
        title="Refresh now"
        aria-label="Refresh dashboard"
        @click="refresh({ includeRepo: true })"
      >
        <span class="material-symbols-outlined text-[18px]" :class="refreshing ? 'animate-spin' : ''">refresh</span>
      </button>
    </div>
  </div>

  <div v-if="loadError" class="mb-lg flex items-center gap-3 rounded-lg border border-error bg-error-container/20 px-4 py-3 text-body-sm text-error" role="alert">
    <span class="material-symbols-outlined text-[20px]">error</span>
    <span class="flex-1">{{ loadError }}</span>
    <button type="button" class="shrink-0 rounded-lg border border-error px-3 py-1 font-medium hover:bg-error/10" @click="load">Try again</button>
  </div>

  <div
    class="grid grid-cols-1 gap-md mb-lg"
    :class="featureFlags.repoAnalysisEnabled ? 'md:grid-cols-3 lg:grid-cols-6' : 'md:grid-cols-2'"
  >
    <div class="bg-surface-container border border-outline-variant p-md rounded hover:border-outline transition-colors">
      <div class="flex justify-between items-start mb-sm">
        <h3 class="text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider">Total Activity</h3>
        <span class="material-symbols-outlined text-outline-variant text-[18px]">dashboard</span>
      </div>
      <p class="text-display-lg font-display-lg text-on-surface">{{ totalActivity }}</p>
    </div>
    <div v-if="featureFlags.repoAnalysisEnabled" class="bg-surface-container border border-outline-variant p-md rounded hover:border-outline transition-colors">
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
    <div v-if="featureFlags.repoAnalysisEnabled" class="bg-surface-container border border-outline-variant p-md rounded hover:border-outline transition-colors">
      <div class="flex justify-between items-start mb-sm">
        <h3 class="text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider">Saved Projects</h3>
        <span class="material-symbols-outlined text-outline-variant text-[18px]">folder_shared</span>
      </div>
      <p class="text-display-lg font-display-lg text-on-surface">{{ projects.length }}</p>
    </div>
    <div v-if="featureFlags.repoAnalysisEnabled" class="bg-surface-container border border-outline-variant p-md rounded hover:border-outline transition-colors">
      <div class="flex justify-between items-start mb-sm">
        <h3 class="text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider">Completed</h3>
        <span class="material-symbols-outlined text-outline-variant text-[18px]">task_alt</span>
      </div>
      <p class="text-display-lg font-display-lg text-on-surface">{{ completedAnalyses }}</p>
    </div>
    <div v-if="featureFlags.repoAnalysisEnabled" class="bg-surface-container border border-outline-variant p-md rounded hover:border-outline transition-colors">
      <div class="flex justify-between items-start mb-sm">
        <h3 class="text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider">Avg ECQS Score</h3>
        <span class="material-symbols-outlined text-outline-variant text-[18px]">speed</span>
      </div>
      <p class="text-display-lg font-display-lg text-on-surface">{{ avgScore !== null ? avgScore.toFixed(1) : "—" }}</p>
    </div>
  </div>

  <section class="mb-lg" aria-labelledby="workspace-analytics-heading">
    <div class="mb-sm flex items-baseline justify-between">
      <h2 id="workspace-analytics-heading" class="font-headline-md text-headline-md text-on-surface">Workspace Analytics</h2>
      <NuxtLink to="/workspace/compare" class="text-label-caps font-label-caps text-primary hover:underline">Open Workspace →</NuxtLink>
    </div>

    <div class="grid grid-cols-2 gap-md mb-md lg:grid-cols-4">
      <div class="bg-surface-container border border-outline-variant p-md rounded">
        <h3 class="mb-sm text-label-caps font-label-caps uppercase tracking-wider text-on-surface-variant">Avg ECQS Score</h3>
        <p class="text-display-lg font-display-lg text-on-surface">{{ analytics?.avgScore != null ? analytics.avgScore.toFixed(1) : "—" }}</p>
        <p class="mt-1 text-body-sm text-on-surface-variant">across {{ analytics?.scored ?? 0 }} scored {{ analytics?.scored === 1 ? "run" : "runs" }}</p>
      </div>
      <div class="bg-surface-container border border-outline-variant p-md rounded">
        <h3 class="mb-sm text-label-caps font-label-caps uppercase tracking-wider text-on-surface-variant">Latest Score</h3>
        <p class="flex items-baseline gap-2 text-display-lg font-display-lg text-on-surface">
          {{ analytics?.latestScore != null ? analytics.latestScore.toFixed(1) : "—" }}
          <span
            v-if="scoreDelta !== null && scoreDelta !== 0"
            class="flex items-center text-body-sm font-medium"
            :class="scoreDelta > 0 ? 'text-primary' : 'text-error'"
            :title="`${scoreDelta > 0 ? 'Up' : 'Down'} ${Math.abs(scoreDelta).toFixed(1)} from the previous run`"
          >
            <span class="material-symbols-outlined text-[16px]">{{ scoreDelta > 0 ? "arrow_upward" : "arrow_downward" }}</span>
            {{ Math.abs(scoreDelta).toFixed(1) }}
          </span>
        </p>
        <p class="mt-1 text-body-sm text-on-surface-variant">{{ scoreDelta === null ? "most recent scored run" : "vs the previous scored run" }}</p>
        <div v-if="analytics?.latestRunId" class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-label-caps font-label-caps">
          <NuxtLink :to="`/workspace/history/${analytics.latestRunId}`" class="text-primary hover:underline">View result →</NuxtLink>
          <NuxtLink :to="{ path: '/workspace/compare', query: { run: analytics.latestRunId } }" class="text-primary hover:underline">Open source</NuxtLink>
        </div>
      </div>
      <div class="bg-surface-container border border-outline-variant p-md rounded">
        <h3 class="mb-sm text-label-caps font-label-caps uppercase tracking-wider text-on-surface-variant">Best Score</h3>
        <p class="text-display-lg font-display-lg text-on-surface">{{ analytics?.bestScore != null ? analytics.bestScore.toFixed(1) : "—" }}</p>
        <p class="mt-1 text-body-sm text-on-surface-variant">highest across all runs</p>
        <div v-if="analytics?.bestRunId" class="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-label-caps font-label-caps">
          <NuxtLink :to="`/workspace/history/${analytics.bestRunId}`" class="text-primary hover:underline">View result →</NuxtLink>
          <NuxtLink :to="{ path: '/workspace/compare', query: { run: analytics.bestRunId } }" class="text-primary hover:underline">Open source</NuxtLink>
        </div>
      </div>
      <div class="bg-surface-container border border-outline-variant p-md rounded">
        <h3 class="mb-sm text-label-caps font-label-caps uppercase tracking-wider text-on-surface-variant">Runs · Last 14 Days</h3>
        <p class="text-display-lg font-display-lg text-on-surface">{{ (analytics?.activity ?? []).reduce((sum, d) => sum + d.count, 0) }}</p>
        <div class="mt-2 flex h-6 items-end gap-0.5" role="img" aria-label="Runs per day over the last 14 days">
          <span
            v-for="day in analytics?.activity ?? []"
            :key="day.date"
            class="flex-1 rounded-sm"
            :class="day.count > 0 ? 'bg-primary' : 'bg-surface-container-highest'"
            :style="{ height: `${day.count > 0 ? Math.max(12, (day.count / activityMax) * 100) : 8}%` }"
            :title="`${day.date}: ${day.count} run${day.count === 1 ? '' : 's'}`"
          />
        </div>
      </div>
    </div>

    <div class="grid grid-cols-1 gap-md lg:grid-cols-3">
      <div class="bg-surface-container border border-outline-variant rounded p-md lg:col-span-2">
        <h3 class="mb-1 font-headline-md text-headline-md text-on-surface">Score Trend</h3>
        <p class="mb-4 text-label-caps font-label-caps uppercase tracking-widest text-on-surface-variant">
          {{ workspaceTrendPoints.length > 0 ? `Last ${workspaceTrendPoints.length} scored runs` : "No data yet" }}
        </p>
        <div v-if="workspaceTrendPoints.length >= 2" class="h-32 w-full">
          <ScoreTrendChart :points="workspaceTrendPoints" aria-label="ECQS score of recent workspace runs" />
        </div>
        <p v-else class="text-body-sm text-on-surface-variant">
          {{ workspaceTrendPoints.length === 1 ? "One scored run so far - a trend needs at least two." : "Run a static analysis in the Workspace to start tracking a trend." }}
        </p>
      </div>
      <div class="bg-surface-container border border-outline-variant rounded p-md">
        <h3 class="mb-4 font-headline-md text-headline-md text-on-surface">Runs by Type</h3>
        <ul class="space-y-3">
          <li v-for="item in kindBreakdown" :key="item.kind">
            <div class="mb-1 flex justify-between text-body-sm">
              <span class="text-on-surface">{{ item.label }}</span>
              <span class="font-code-sm text-code-sm text-on-surface-variant">{{ item.count }}</span>
            </div>
            <div class="h-2 overflow-hidden rounded-full bg-surface-container-highest">
              <div class="h-full rounded-full transition-[width] duration-500" :class="KIND_BAR_CLASS[item.kind]" :style="{ width: `${item.percent}%` }" />
            </div>
          </li>
        </ul>
      </div>
    </div>
  </section>

  <div class="grid grid-cols-1 gap-md mb-lg" :class="featureFlags.repoAnalysisEnabled ? 'lg:grid-cols-2' : ''">
    <div v-if="featureFlags.repoAnalysisEnabled" class="bg-surface-container border border-outline-variant rounded flex flex-col">
      <div class="px-md py-sm border-b border-outline-variant flex justify-between items-center bg-surface-container-highest rounded-t">
        <h2 class="flex items-center gap-2 font-headline-md text-headline-md text-on-surface">Repo Analyses <ListCount v-if="!loading" :count="rows.length" label="analyses" singular="analysis" /></h2>
      </div>
      <div class="overflow-x-auto flex-1 max-h-[28rem] overflow-y-auto">
        <table class="w-full text-left border-collapse">
          <thead>
            <tr class="border-b border-outline-variant bg-surface-container-low">
              <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant w-32">Date</th>
              <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant">Project</th>
              <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant w-32">Status</th>
              <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant w-24 text-right">Score</th>
              <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant w-24 text-right">Actions</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-outline-variant bg-surface">
            <tr v-if="loading">
              <td colspan="5" class="px-md py-6 text-center text-body-sm text-on-surface-variant">Loading…</td>
            </tr>
            <tr v-else-if="rows.length === 0">
              <td colspan="5" class="px-md py-6 text-center text-body-sm text-on-surface-variant">
                No repo analyses yet. <NuxtLink to="/submissions/new" class="text-primary hover:underline">Submit an analysis</NuxtLink>.
              </td>
            </tr>
            <tr v-for="row in rows" :key="row.analysisId ?? row.date" class="hover:bg-surface-container transition-colors group">
              <td class="px-md py-3 text-code-xs font-code-xs text-on-surface-variant">{{ new Date(row.date).toLocaleDateString() }}</td>
              <td class="px-md py-3 font-medium text-on-surface text-body-sm">{{ row.projectName }}</td>
              <td class="px-md py-3">
                <span class="inline-flex items-center px-1.5 py-0.5 border text-[10px] font-bold uppercase rounded" :class="statusBadgeClass(row.status)">{{ row.status }}</span>
              </td>
              <td class="px-md py-3 font-code-xs text-code-xs text-right" :class="scoreColorClass(row.score)">{{ row.score !== null ? row.score.toFixed(1) : "—" }}</td>
              <td class="px-md py-3 text-right">
                <div class="flex gap-3 justify-end transition-opacity lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100">
                  <NuxtLink v-if="row.analysisId" :to="`/analyses/${row.analysisId}/results`" class="text-primary hover:text-primary-fixed text-label-caps font-label-caps">View</NuxtLink>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <div class="bg-surface-container border border-outline-variant rounded flex flex-col">
      <div class="px-md py-sm border-b border-outline-variant flex justify-between items-center bg-surface-container-highest rounded-t">
        <h2 class="flex flex-wrap items-center gap-2 font-headline-md text-headline-md text-on-surface">
          Workspace Runs
          <ListCount v-if="!loading" :count="workspaceRuns.length" :total="workspaceRunsTotal" label="runs" singular="run" />
        </h2>
        <NuxtLink to="/workspace/history" class="text-label-caps font-label-caps text-primary hover:underline">
          {{ workspaceRunsTotal > workspaceRuns.length ? `View all ${workspaceRunsTotal.toLocaleString()} →` : "Workspace History →" }}
        </NuxtLink>
      </div>
      <div class="overflow-x-auto flex-1 max-h-[28rem] overflow-y-auto">
        <table class="w-full text-left border-collapse">
          <thead>
            <tr class="border-b border-outline-variant bg-surface-container-low">
              <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant w-32">Date</th>
              <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant w-40">Kind</th>
              <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant">Source</th>
              <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant w-24 text-right">Actions</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-outline-variant bg-surface">
            <tr v-if="loading">
              <td colspan="4" class="px-md py-6 text-center text-body-sm text-on-surface-variant">Loading…</td>
            </tr>
            <tr v-else-if="workspaceRuns.length === 0">
              <td colspan="4" class="px-md py-6 text-center text-body-sm text-on-surface-variant">
                No workspace runs yet. <NuxtLink to="/workspace/compare" class="text-primary hover:underline">Use the Workspace</NuxtLink>.
              </td>
            </tr>
            <tr v-for="run in workspaceRuns" :key="run.id" class="hover:bg-surface-container transition-colors group">
              <td class="px-md py-3 text-code-xs font-code-xs text-on-surface-variant">{{ new Date(run.createdAt).toLocaleDateString() }}</td>
              <td class="px-md py-3 text-body-sm text-on-surface-variant">{{ WORKSPACE_KIND_LABEL[run.kind] }}</td>
              <td class="px-md py-3 font-code-sm text-code-sm text-on-surface-variant">
                {{ run.sourceAFilename }}<span v-if="run.sourceBFilename"> · {{ run.sourceBFilename }}</span>
              </td>
              <td class="px-md py-3 text-right">
                <div class="flex gap-3 justify-end transition-opacity lg:opacity-0 lg:group-hover:opacity-100 lg:group-focus-within:opacity-100">
                  <NuxtLink :to="`/workspace/history/${run.id}`" class="text-primary hover:text-primary-fixed text-label-caps font-label-caps">View</NuxtLink>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>

  <div v-if="featureFlags.repoAnalysisEnabled" class="bg-surface-container border border-outline-variant rounded p-md mb-lg">
    <div class="flex justify-between items-start mb-4">
      <div>
        <h2 class="font-headline-md text-headline-md mb-1 text-on-surface">Score Trends</h2>
        <p class="text-label-caps font-label-caps text-on-surface-variant uppercase tracking-widest">
          {{ scoreTrendPoints.length > 0 ? `${scoreTrendPoints.length} scored analyses` : "No data yet" }}
        </p>
      </div>
    </div>
    <div v-if="scoreTrendPoints.length >= 2" class="h-32 w-full relative mb-4">
      <ScoreTrendChart :points="scoreTrendPoints" aria-label="ECQS score of repo analyses" />
    </div>
    <p v-if="scoreTrendPoints.length === 0" class="text-body-sm text-on-surface-variant">
      No scored analyses yet. Submit and evaluate a repo to start tracking a trend.
    </p>
    <p v-else-if="scoreTrendPoints.length === 1" class="text-body-sm text-on-surface-variant">
      Only one scored analysis so far ({{ scoreTrendPoints[0]!.value.toFixed(1) }}) - a trend needs at least two.
    </p>
    <p v-else class="text-body-sm text-on-surface-variant">
      ECQS score across all completed, evaluated repo analyses - oldest to newest.
    </p>
  </div>

  <footer class="mt-8 w-full py-4 flex justify-between items-center border-t border-outline-variant">
    <div class="flex items-center gap-4">
      <span class="font-label-caps text-label-caps text-outline-variant tracking-widest uppercase">ECQS Enterprise</span>
      <span class="text-body-sm text-on-surface-variant">© 2026. All rights reserved.</span>
    </div>
  </footer>
  </div>
</template>
