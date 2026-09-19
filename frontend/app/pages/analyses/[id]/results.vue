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

interface EvaluationDTO {
  score: number;
  breakdown: Record<string, { value: number; weight: number; contribution: number }>;
  createdAt: string;
}

interface AiReview {
  score?: number;
  summary?: string;
  strengths?: string[];
  concerns?: string[];
  error?: string;
}

const route = useRoute();
const { request } = useApi();

const analysis = ref<AnalysisDetailDTO | null>(null);
const evaluation = ref<EvaluationDTO | null>(null);
const loading = ref(true);
const notFound = ref(false);

const aiReview = computed<AiReview | null>(() => {
  const r = analysis.value?.results.find((r) => r.kind === "ai");
  return (r?.payload as AiReview) ?? null;
});

const dynamicResult = computed(() => {
  const r = analysis.value?.results.find((r) => r.kind === "dynamic");
  return r?.payload as { exitCode: number | null; output: string; durationMs: number; timedOut: boolean } | undefined;
});

function scoreColor(score: number) {
  if (score >= 75) return "text-primary";
  if (score >= 50) return "text-tertiary";
  return "text-error";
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

onMounted(load);
</script>

<template>
  <div class="max-w-[1200px] mx-auto space-y-6 pb-12">
    <div v-if="loading" class="text-body-sm text-on-surface-variant">Loading…</div>
    <div v-else-if="notFound" class="text-body-sm text-error">Analysis not found.</div>
    <template v-else-if="analysis">
      <div class="flex items-center justify-between">
        <div>
          <h1 class="font-display text-display text-on-surface">Analysis Results</h1>
          <p class="text-on-surface-variant font-body-md mt-1">Submission {{ analysis.submissionId }}</p>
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
        </div>
      </div>

      <div class="grid grid-cols-12 gap-6">
        <div class="col-span-12 lg:col-span-4 bg-surface-container-lowest border border-outline-variant rounded-xl p-6 flex flex-col justify-between">
          <div>
            <div class="flex justify-between items-start mb-6">
              <span class="bg-primary text-on-primary text-label-caps font-label-caps px-3 py-1 rounded-full uppercase tracking-wider">ECQS Score</span>
              <span class="material-symbols-outlined text-primary" style="font-variation-settings: 'FILL' 1">verified</span>
            </div>
            <p v-if="evaluation" class="font-display text-display" :class="scoreColor(evaluation.score)">{{ evaluation.score.toFixed(1) }}</p>
            <p v-else class="text-body-sm text-on-surface-variant">Not yet evaluated.</p>
          </div>
        </div>

        <div class="col-span-12 lg:col-span-8 bg-surface-container-lowest border border-outline-variant rounded-xl p-6">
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
          <p v-else class="text-body-sm text-on-surface-variant">{{ aiReview?.error ?? "AI review not available." }}</p>
        </div>
      </div>

      <section v-if="evaluation" class="bg-surface-container-lowest border border-outline-variant rounded-xl overflow-hidden shadow-sm">
        <div class="px-6 py-4 border-b border-outline-variant bg-surface-container-low">
          <h3 class="font-headline-md text-headline-md text-on-surface">Metric Breakdown</h3>
        </div>
        <table class="w-full text-left border-collapse">
          <thead class="bg-surface-container-high">
            <tr>
              <th class="p-4 text-label-caps font-label-caps text-on-surface-variant uppercase border-b border-outline-variant">Metric</th>
              <th class="p-4 text-label-caps font-label-caps text-on-surface-variant uppercase border-b border-outline-variant text-center">Weight</th>
              <th class="p-4 text-label-caps font-label-caps text-on-surface-variant uppercase border-b border-outline-variant text-right">Value</th>
              <th class="p-4 text-label-caps font-label-caps text-on-surface-variant uppercase border-b border-outline-variant text-right">Contribution</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-outline-variant">
            <tr v-for="(entry, name) in evaluation.breakdown" :key="name" class="hover:bg-surface-container-low transition-colors">
              <td class="p-4 font-semibold text-on-surface capitalize">{{ name }}</td>
              <td class="p-4 text-center text-on-surface-variant font-medium">{{ entry.weight }}</td>
              <td class="p-4 font-code-md text-code-md">{{ entry.value }}</td>
              <td class="p-4 font-code-md text-code-md">{{ entry.contribution.toFixed(1) }}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <section v-if="dynamicResult" class="bg-surface-container-lowest border border-outline-variant rounded-xl overflow-hidden shadow-sm">
        <div class="px-6 py-4 border-b border-outline-variant bg-surface-container-low flex items-center justify-between">
          <h3 class="font-headline-md text-headline-md text-on-surface">Dynamic Test Output</h3>
          <span class="text-code-xs font-code-xs text-on-surface-variant">exit {{ dynamicResult.exitCode }} · {{ dynamicResult.durationMs }}ms</span>
        </div>
        <pre class="p-4 font-code-sm text-code-sm text-on-surface-variant bg-surface-container-low overflow-x-auto max-h-64 overflow-y-auto">{{ dynamicResult.output }}</pre>
      </section>
    </template>
  </div>
</template>
