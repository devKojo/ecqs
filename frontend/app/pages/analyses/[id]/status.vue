<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });
useHead({ title: "Analysis Status | ECQS" });

interface AnalysisDetailDTO {
  id: string;
  submissionId: string;
  status: string;
  // Why the analysis failed, in plain language (only set when status is FAILED).
  failureReason?: string | null;
  createdAt: string;
  results: { id: string; kind: string; payload: unknown }[];
  metrics: { id: string; name: string; value: number }[];
}

const STAGES = ["SUBMITTED", "QUEUED", "PROCESSING", "ANALYSIS_COMPLETE", "COMPLETED"];

const route = useRoute();
const { request } = useApi();

const analysis = ref<AnalysisDetailDTO | null>(null);
const notFound = ref(false);
let poller: ReturnType<typeof setInterval> | undefined;

const currentStageIndex = computed(() => {
  if (!analysis.value) return -1;
  if (analysis.value.status === "FAILED") return -1;
  return STAGES.indexOf(analysis.value.status);
});

async function poll() {
  try {
    analysis.value = await request<AnalysisDetailDTO>(`/analyses/${route.params.id}`);
    if (analysis.value.status === "ANALYSIS_COMPLETE" || analysis.value.status === "COMPLETED" || analysis.value.status === "FAILED") {
      if (poller) clearInterval(poller);
    }
  } catch {
    notFound.value = true;
    if (poller) clearInterval(poller);
  }
}

onMounted(() => {
  poll();
  poller = setInterval(poll, 3000);
});
onUnmounted(() => {
  if (poller) clearInterval(poller);
});
</script>

<template>
  <div class="max-w-[700px] mx-auto space-y-6">
    <PageNotFound v-if="notFound" title="Analysis not found" message="It may have been deleted, or it may belong to a different account." back-to="/workspace/history" back-label="Back to history" />
    <template v-else-if="analysis">
      <AppBreadcrumbs :items="[{ label: 'Dashboard', to: '/dashboard' }, { label: 'Analysis Pipeline' }]" />
      <div>
        <h1 class="font-display-lg text-display-lg text-on-surface mb-2">Analysis Pipeline</h1>
        <p class="text-body-sm text-on-surface-variant">Tracking submission {{ analysis.submissionId }}</p>
      </div>

      <div class="bg-surface-container border border-outline-variant rounded p-md">
        <div v-if="analysis.status === 'FAILED'" class="flex items-start gap-3 text-error" role="alert">
          <span class="material-symbols-outlined mt-0.5">error</span>
          <div class="space-y-1">
            <p class="text-body-md font-medium">Analysis failed</p>
            <p class="text-body-sm text-on-surface-variant">{{ analysis.failureReason || "Something went wrong while analysing this repository. Please try again in a moment." }}</p>
            <NuxtLink to="/submissions/new" class="inline-flex items-center gap-1 text-body-sm font-medium text-primary hover:underline">
              <span class="material-symbols-outlined text-[16px]">refresh</span>Start a new analysis
            </NuxtLink>
          </div>
        </div>
        <div v-else class="flex items-center justify-between">
          <div v-for="(stage, i) in STAGES" :key="stage" class="flex-1 flex flex-col items-center relative">
            <div
              class="w-8 h-8 rounded-full flex items-center justify-center border-2 z-10"
              :class="i <= currentStageIndex ? 'bg-primary border-primary text-on-primary' : 'border-outline-variant text-on-surface-variant'"
            >
              <span v-if="i < currentStageIndex" class="material-symbols-outlined text-[16px]">check</span>
              <span v-else-if="i === currentStageIndex" class="material-symbols-outlined text-[16px] animate-spin">progress_activity</span>
            </div>
            <span class="text-code-xs font-code-xs text-on-surface-variant mt-2 text-center">{{ stage.replace("_", " ") }}</span>
            <div v-if="i < STAGES.length - 1" class="absolute top-4 left-1/2 w-full h-0.5" :class="i < currentStageIndex ? 'bg-primary' : 'bg-outline-variant'" />
          </div>
        </div>
      </div>

      <div v-if="analysis.status === 'ANALYSIS_COMPLETE' || analysis.status === 'COMPLETED'" class="flex justify-center">
        <NuxtLink :to="`/analyses/${analysis.id}/results`" class="bg-primary text-on-primary px-6 py-3 rounded font-label-caps text-label-caps uppercase tracking-wider hover:bg-primary-container transition-all flex items-center gap-2">
          View Results
          <span class="material-symbols-outlined text-[18px]">arrow_forward</span>
        </NuxtLink>
      </div>
    </template>
  </div>
</template>
