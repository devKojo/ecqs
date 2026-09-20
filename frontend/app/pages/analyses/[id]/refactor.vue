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
const selectedConcern = ref("");
const generating = ref(false);
const error = ref("");
const latestResult = ref<RefactorResultDTO | null>(null);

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
    if (!selectedConcern.value && concerns.value.length > 0) selectedConcern.value = concerns.value[0]!;
  } catch {
    notFound.value = true;
  } finally {
    loading.value = false;
  }
}

async function generate() {
  if (!selectedConcern.value) return;
  error.value = "";
  generating.value = true;
  latestResult.value = null;
  try {
    latestResult.value = await request<RefactorResultDTO>(`/analyses/${analysisId}/refactor`, {
      method: "POST",
      body: { concern: selectedConcern.value },
    });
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
    <div v-if="loading" class="text-body-sm text-on-surface-variant">Loading…</div>
    <div v-else-if="notFound" class="text-body-sm text-error">Analysis not found.</div>
    <template v-else>
      <AppBreadcrumbs :items="breadcrumbItems" />
      <div class="flex items-center justify-between">
        <div>
          <h1 class="font-display-lg text-display-lg text-on-surface mb-2">AI-Powered Refactor Workspace</h1>
          <p class="text-body-sm text-on-surface-variant">Pick a concern from the AI review and generate a concrete fix.</p>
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
          <h2 class="font-headline-md text-headline-md text-on-surface">Select a concern</h2>
          <div class="space-y-2">
            <label
              v-for="(concern, i) in concerns"
              :key="i"
              class="flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors"
              :class="selectedConcern === concern ? 'border-primary bg-primary-container/10' : 'border-outline-variant hover:bg-surface-container-high'"
            >
              <input v-model="selectedConcern" type="radio" :value="concern" class="mt-1 text-primary">
              <span class="text-body-sm text-on-surface">{{ concern }}</span>
            </label>
          </div>
          <button
            :disabled="generating || !selectedConcern"
            class="bg-primary text-on-primary px-4 py-2 rounded font-label-caps text-label-caps uppercase tracking-wider hover:bg-primary-container transition-all disabled:opacity-60 flex items-center gap-2"
            @click="generate"
          >
            <span class="material-symbols-outlined text-[18px]">auto_fix_high</span>
            {{ generating ? "Generating..." : "Generate Refactor" }}
          </button>
          <p v-if="error" class="text-body-sm text-error">{{ error }}</p>
        </div>

        <RefactorSuggestionCard
          v-if="latestResult"
          :key="latestResult.id"
          :file="latestResult.file"
          :concern="latestResult.concern"
          :explanation="latestResult.explanation"
          :before="latestResult.before"
          :after="latestResult.after"
        />
      </template>
    </template>
  </div>
</template>
