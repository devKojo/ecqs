<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });
useHead({ title: "AI-Powered Refactor Workspace | ECQS" });

interface AnalysisDetailDTO {
  id: string;
  submissionId: string;
  status: string;
  results: { id: string; kind: string; payload: Record<string, unknown> }[];
}

interface AiReview {
  concerns?: string[];
  error?: string;
}

interface RefactorResultDTO {
  id: string;
  concern: string;
  file: string;
  explanation: string;
  before: string;
  after: string;
}

const route = useRoute();
const { request } = useApi();
const analysisId = route.params.id as string;

const analysis = ref<AnalysisDetailDTO | null>(null);
const loading = ref(true);
const notFound = ref(false);
const generating = ref(false);
const error = ref("");
const results = ref<RefactorResultDTO[]>([]);
const resultIndex = ref(0);

// RefactorSlider pages through suggestions by "issue"; here that is the review concern each fix addresses.
const slides = computed(() => results.value.map((r) => ({ ...r, issue: r.concern })));

const concerns = computed(() => {
  const r = analysis.value?.results.find((r) => r.kind === "ai");
  return ((r?.payload as AiReview)?.concerns ?? []) as string[];
});

const submissionId = computed(() => analysis.value?.submissionId);
const { projectId, projectName } = useProjectBreadcrumb(submissionId);
const breadcrumbItems = computed(() => [
  { label: "Dashboard", to: "/dashboard" },
  ...(projectId.value && projectName.value ? [{ label: projectName.value, to: `/projects/${projectId.value}` }] : []),
  { label: "Analysis Results", to: `/analyses/${analysisId}/results` },
  { label: "Refactor" },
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

// One request covers every concern in the AI review; the fixes are then paged
// through below instead of being requested one concern at a time.
async function generate() {
  error.value = "";
  generating.value = true;
  results.value = [];
  resultIndex.value = 0;
  try {
    const response = await request<{ suggestions: RefactorResultDTO[] }>(`/analyses/${analysisId}/refactor-all`, {
      method: "POST",
    });
    results.value = response.suggestions;
    if (response.suggestions.length === 0) error.value = "The AI couldn't tie any of the concerns to code in the sampled files.";
  } catch (err) {
    error.value = err instanceof Error ? err.message : "Failed to generate refactor";
  } finally {
    generating.value = false;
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
          <h1 class="font-display-lg text-display-lg text-on-surface mb-2">AI-Powered Refactor Workspace</h1>
          <p class="text-body-sm text-on-surface-variant">Generate a concrete fix for every concern in the AI review, then step through them one by one.</p>
        </div>
        <NuxtLink
          :to="`/analyses/${analysisId}/refactor-results`"
          class="bg-surface-container border border-outline-variant px-4 py-2 rounded-lg text-body-sm font-medium hover:bg-surface-container-high transition-colors flex items-center gap-2 text-on-surface"
        >
          <span class="material-symbols-outlined text-sm">history</span> All Suggestions
        </NuxtLink>
      </div>

      <div v-if="concerns.length === 0" class="bg-surface-container border border-outline-variant rounded-xl p-6 text-body-sm text-on-surface-variant">
        No AI review concerns available for this analysis yet.
      </div>

      <template v-else>
        <div class="bg-surface-container border border-outline-variant rounded-xl p-6 space-y-4">
          <h2 class="font-headline-md text-headline-md text-on-surface">{{ concerns.length }} concern{{ concerns.length === 1 ? "" : "s" }} from the AI review</h2>
          <ul class="space-y-2">
            <li v-for="(concern, i) in concerns" :key="i" class="flex items-start gap-3 p-3 rounded-lg border border-outline-variant text-body-sm text-on-surface">
              <span class="material-symbols-outlined text-[18px] text-on-surface-variant">report</span>
              {{ concern }}
            </li>
          </ul>
          <button
            :disabled="generating"
            class="bg-primary text-on-primary px-4 py-2 rounded font-label-caps text-label-caps uppercase tracking-wider hover:bg-primary-container transition-all disabled:opacity-60 flex items-center gap-2"
            @click="generate"
          >
            <span class="material-symbols-outlined text-[18px]">auto_fix_high</span>
            {{ generating ? "Generating all fixes..." : results.length ? "Regenerate All Fixes" : "Generate Fixes for All Concerns" }}
          </button>
          <ErrorTerminal v-if="error" :message="error" />
        </div>

        <div v-if="slides.length" class="bg-surface-container-lowest border border-outline-variant rounded-xl overflow-hidden">
          <RefactorSlider v-model:index="resultIndex" :suggestions="slides">
            <template #slide="{ suggestion }">
              <RefactorSuggestionCard
                :key="suggestion.id"
                :file="suggestion.file ?? ''"
                :concern="suggestion.concern"
                :explanation="suggestion.explanation"
                :before="suggestion.before"
                :after="suggestion.after"
              />
            </template>
          </RefactorSlider>
        </div>
      </template>
    </template>
  </div>
</template>
