<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });
useHead({ title: "Code Comparison Workspace | ECQS" });

interface AnalysisDetailDTO {
  id: string;
  submissionId: string;
  status: string;
  results: { id: string; kind: string; payload: Record<string, unknown> }[];
}

interface SubmissionDTO {
  id: string;
  projectId: string;
  sourceUrl: string;
  createdAt: string;
  analysisId: string | null;
  status: string | null;
}

interface EvaluationDTO {
  score: number;
  breakdown: Record<string, { value: number; weight: number; contribution: number }>;
}

interface Side {
  submission: SubmissionDTO;
  evaluation: EvaluationDTO | null;
  summary: string | null;
}

const route = useRoute();
const { request } = useApi();
const analysisId = route.params.id as string;

const loading = ref(true);
const notFound = ref(false);
const current = ref<Side | null>(null);
const previous = ref<Side | null>(null);
const projectName = ref<string | null>(null);

const breadcrumbItems = computed(() => [
  { label: "Dashboard", to: "/dashboard" },
  ...(current.value && projectName.value ? [{ label: projectName.value, to: `/projects/${current.value.submission.projectId}` }] : []),
  { label: "Analysis Results", to: `/analyses/${analysisId}/results` },
  { label: "Compare" },
]);

async function buildSide(submission: SubmissionDTO): Promise<Side> {
  let evaluation: EvaluationDTO | null = null;
  let summary: string | null = null;
  if (submission.analysisId) {
    try {
      evaluation = await request<EvaluationDTO>(`/evaluations/${submission.analysisId}`);
    } catch {
      evaluation = null;
    }
    try {
      const detail = await request<AnalysisDetailDTO>(`/analyses/${submission.analysisId}`);
      const ai = detail.results.find((r) => r.kind === "ai");
      summary = (ai?.payload as { summary?: string } | undefined)?.summary ?? null;
    } catch {
      summary = null;
    }
  }
  return { submission, evaluation, summary };
}

async function load() {
  loading.value = true;
  try {
    const analysis = await request<AnalysisDetailDTO>(`/analyses/${analysisId}`);
    const submission = await request<SubmissionDTO>(`/submissions/${analysis.submissionId}`);
    current.value = await buildSide(submission);
    try {
      const project = await request<{ name: string }>(`/projects/${submission.projectId}`);
      projectName.value = project.name;
    } catch {
      projectName.value = null;
    }

    const siblings = await request<SubmissionDTO[]>("/submissions", { query: { projectId: submission.projectId } });
    const sorted = siblings
      .filter((s) => s.id !== submission.id)
      .filter((s) => new Date(s.createdAt).getTime() < new Date(submission.createdAt).getTime())
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    if (sorted.length > 0) {
      previous.value = await buildSide(sorted[0]!);
    }
  } catch {
    notFound.value = true;
  } finally {
    loading.value = false;
  }
}

function scoreColor(score: number | undefined) {
  if (score === undefined) return "text-on-surface-variant";
  if (score >= 75) return "text-primary";
  if (score >= 50) return "text-tertiary";
  return "text-error";
}

onMounted(load);
</script>

<template>
  <div class="max-w-[1200px] mx-auto space-y-6 pb-12">
    <div v-if="loading" class="text-body-sm text-on-surface-variant">Loading…</div>
    <div v-else-if="notFound" class="text-body-sm text-error">Analysis not found.</div>
    <template v-else-if="current">
      <AppBreadcrumbs :items="breadcrumbItems" />
      <div>
        <h1 class="font-display-lg text-display-lg text-on-surface">Code Comparison Workspace</h1>
        <p class="text-on-surface-variant font-body-sm mt-1">Comparing this submission against the previous submission for the same project.</p>
      </div>

      <div v-if="!previous" class="bg-surface-container border border-outline-variant rounded-xl p-6 text-body-sm text-on-surface-variant">
        This is the first submission for this project — nothing to compare against yet.
      </div>

      <div v-else class="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div v-for="(side, label) in { Previous: previous, Current: current }" :key="label" class="bg-surface-container border border-outline-variant rounded-xl p-6 space-y-4">
          <div class="flex justify-between items-start">
            <span
              class="text-label-caps font-label-caps px-3 py-1 rounded-full uppercase tracking-wider"
              :class="label === 'Current' ? 'bg-primary text-on-primary' : 'bg-surface-container-high text-on-surface-variant'"
            >{{ label }}</span>
            <span class="text-code-xs font-code-xs text-on-surface-variant">{{ new Date(side.submission.createdAt).toLocaleString() }}</span>
          </div>
          <p class="font-code-xs text-code-xs text-on-surface-variant truncate">{{ side.submission.sourceUrl }}</p>
          <div>
            <p class="text-label-caps font-label-caps text-on-surface-variant uppercase">ECQS Score</p>
            <p class="font-display-lg text-display-lg" :class="scoreColor(side.evaluation?.score)">
              {{ side.evaluation ? side.evaluation.score.toFixed(1) : "—" }}
            </p>
          </div>
          <div v-if="side.evaluation" class="space-y-1">
            <div v-for="(entry, name) in side.evaluation.breakdown" :key="name" class="flex justify-between text-body-sm">
              <span class="text-on-surface-variant capitalize">{{ name }}</span>
              <span class="font-code-xs font-code-xs text-on-surface">{{ entry.value }}</span>
            </div>
          </div>
          <p v-if="side.summary" class="text-body-sm text-on-surface-variant italic border-t border-outline-variant pt-3">{{ side.summary }}</p>
        </div>
      </div>

      <div v-if="previous?.evaluation && current.evaluation" class="bg-surface-container border border-outline-variant rounded-xl p-6">
        <h3 class="font-headline-md text-headline-md text-on-surface mb-2">Score Delta</h3>
        <p
          class="font-display text-display"
          :class="current.evaluation.score >= previous.evaluation.score ? 'text-primary' : 'text-error'"
        >
          {{ current.evaluation.score >= previous.evaluation.score ? "+" : "" }}{{ (current.evaluation.score - previous.evaluation.score).toFixed(1) }}
        </p>
      </div>
    </template>
  </div>
</template>
