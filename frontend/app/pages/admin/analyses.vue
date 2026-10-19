<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });
useHead({ title: "All Analyses | ECQS Admin" });

interface AnalysisSummaryDTO {
  id: string;
  submissionId: string;
  status: string;
  createdAt: string;
  sourceUrl: string | null;
  projectId: string | null;
  projectName: string | null;
  score: number | null;
}

const { request } = useApi();
const analyses = ref<AnalysisSummaryDTO[]>([]);
const loading = ref(true);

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

onMounted(async () => {
  try {
    analyses.value = await request<AnalysisSummaryDTO[]>("/analyses");
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <div class="max-w-[1100px] mx-auto space-y-6">
    <AppBreadcrumbs :items="[{ label: 'Dashboard', to: '/dashboard' }, { label: 'All Analyses' }]" />
    <h1 class="font-display-lg text-display-lg text-on-surface mb-2">All Analyses</h1>

    <div class="bg-surface-container border border-outline-variant rounded overflow-hidden">
      <div class="flex flex-wrap items-center justify-between gap-2 border-b border-outline-variant bg-surface-container-highest px-md py-sm">
        <h2 class="font-headline-md text-headline-md text-on-surface">Analyses</h2>
        <ListCount v-if="!loading" :count="analyses.length" label="analyses" singular="analysis" />
      </div>
      <div v-if="loading" class="p-md text-center text-body-sm text-on-surface-variant">Loading…</div>
      <div v-else-if="analyses.length === 0" class="p-md text-center text-body-sm text-on-surface-variant">No analyses yet.</div>
      <div v-else class="overflow-x-auto">
        <table class="w-full min-w-[32rem] text-left border-collapse">
        <thead>
          <tr class="border-b border-outline-variant bg-surface-container-low">
            <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant w-32">Date</th>
            <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant">Project</th>
            <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant">Source</th>
            <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant w-32">Status</th>
            <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant w-24 text-right">Score</th>
            <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant w-24 text-right">Actions</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-outline-variant bg-surface">
          <tr v-for="a in analyses" :key="a.id" class="hover:bg-surface-container transition-colors group">
            <td class="px-md py-3 text-code-xs font-code-xs text-on-surface-variant">{{ new Date(a.createdAt).toLocaleDateString() }}</td>
            <td class="px-md py-3 font-medium text-on-surface text-body-sm">
              <NuxtLink v-if="a.projectId" :to="`/projects/${a.projectId}`" class="hover:underline">{{ a.projectName }}</NuxtLink>
              <span v-else>—</span>
            </td>
            <td class="px-md py-3 font-code-xs text-code-xs text-on-surface-variant truncate max-w-[240px]">{{ a.sourceUrl }}</td>
            <td class="px-md py-3">
              <span class="inline-flex items-center px-1.5 py-0.5 border text-[10px] font-bold uppercase rounded" :class="statusBadgeClass(a.status)">{{ a.status }}</span>
            </td>
            <td class="px-md py-3 font-code-xs text-code-xs text-right" :class="scoreColorClass(a.score)">{{ a.score !== null ? a.score.toFixed(1) : "—" }}</td>
            <td class="px-md py-3 text-right">
              <div class="flex gap-3 justify-end opacity-0 group-hover:opacity-100 transition-opacity">
                <NuxtLink :to="`/analyses/${a.id}/results`" class="text-primary hover:text-primary-fixed text-label-caps font-label-caps">View</NuxtLink>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
      </div>
    </div>
  </div>
</template>
