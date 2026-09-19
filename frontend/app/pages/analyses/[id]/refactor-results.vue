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
    <div v-if="loading" class="text-body-sm text-on-surface-variant">Loading…</div>
    <div v-else-if="notFound" class="text-body-sm text-error">Analysis not found.</div>
    <template v-else>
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

      <div v-for="r in refactors" :key="r.id" class="bg-surface-container-lowest border border-outline-variant rounded-xl overflow-hidden">
        <div class="px-6 py-4 border-b border-outline-variant bg-surface-container-low">
          <h3 class="font-headline-md text-headline-md text-on-surface">{{ r.file }}</h3>
          <p class="text-body-sm text-on-surface-variant mt-1 italic">Concern: {{ r.concern }}</p>
          <p class="text-body-sm text-on-surface mt-2">{{ r.explanation }}</p>
        </div>
        <div class="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-outline-variant">
          <div class="p-4">
            <span class="text-label-caps font-label-caps text-error uppercase tracking-wider">Before</span>
            <pre class="mt-2 font-code-sm text-code-sm text-on-surface-variant bg-surface-container-low rounded p-3 overflow-x-auto">{{ r.before }}</pre>
          </div>
          <div class="p-4">
            <span class="text-label-caps font-label-caps text-primary uppercase tracking-wider">After</span>
            <pre class="mt-2 font-code-sm text-code-sm text-on-surface-variant bg-surface-container-low rounded p-3 overflow-x-auto">{{ r.after }}</pre>
          </div>
        </div>
      </div>
    </template>
  </div>
</template>
