<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });
useHead({ title: "Refactor Results | ECQS" });

interface RefactorPayload {
  concern: string;
  file: string;
  explanation: string;
  before: string;
  after: string;
}

interface AnalysisDetailDTO {
  id: string;
  submissionId: string;
  results: { id: string; kind: string; payload: Record<string, unknown> }[];
}

const route = useRoute();
const { request } = useApi();
const analysisId = route.params.id as string;

const analysis = ref<AnalysisDetailDTO | null>(null);
const loading = ref(true);
const notFound = ref(false);

const refactors = computed(() => {
  if (!analysis.value) return [];
  return analysis.value.results
    .filter((r) => r.kind === "refactor")
    .map((r) => ({ id: r.id, ...(r.payload as unknown as RefactorPayload) }));
});

const submissionId = computed(() => analysis.value?.submissionId);
const { projectId, projectName } = useProjectBreadcrumb(submissionId);
const breadcrumbItems = computed(() => [
  { label: "Dashboard", to: "/dashboard" },
  ...(projectId.value && projectName.value ? [{ label: projectName.value, to: `/projects/${projectId.value}` }] : []),
  { label: "Analysis Results", to: `/analyses/${analysisId}/results` },
  { label: "Refactor Results" },
]);

async function load() {
  loading.value = true;
  try {
    analysis.value = await request<AnalysisDetailDTO>(`/analyses/${analysisId}`);
  } catch {
    notFound.value = true;
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="max-w-[1100px] mx-auto space-y-6 pb-12">
    <PageLoading v-if="loading" label="Loading analysis" />
    <PageNotFound v-else-if="notFound" title="Analysis not found" message="It may have been deleted, or it may belong to a different account." back-to="/workspace/history" back-label="Back to history" />
    <template v-else>
      <AppBreadcrumbs :items="breadcrumbItems" />
      <div class="flex items-center justify-between">
        <div>
          <h1 class="font-display text-display text-on-surface">Refactor Results</h1>
          <p class="text-on-surface-variant font-body-md mt-1">All AI-generated fixes for this analysis.</p>
        </div>
        <NuxtLink
          :to="`/analyses/${analysisId}/refactor`"
          class="bg-primary text-on-primary px-4 py-2 rounded-lg text-body-md font-medium hover:bg-primary-container transition-colors flex items-center gap-2"
        >
          <span class="material-symbols-outlined text-sm">add</span> Generate New
        </NuxtLink>
      </div>

      <div v-if="refactors.length === 0" class="bg-surface-container-lowest border border-outline-variant rounded-xl p-6 text-body-sm text-on-surface-variant">
        No refactor suggestions generated yet.
      </div>

      <RefactorSuggestionCard
        v-for="r in refactors"
        :key="r.id"
        :file="r.file"
        :concern="r.concern"
        :explanation="r.explanation"
        :before="r.before"
        :after="r.after"
      />
    </template>
  </div>
</template>
