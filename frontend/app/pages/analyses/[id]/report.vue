<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });
useHead({ title: "Diagnostic Report | ECQS" });

interface ReportDTO {
  id: string;
  analysisId: string;
  s3Key: string;
  downloadUrl: string;
}

const route = useRoute();
const { request } = useApi();

const analysisId = route.params.id as string;
const report = ref<ReportDTO | null>(null);
const loading = ref(true);
const generating = ref(false);
const error = ref("");

const submissionId = ref<string | undefined>();
const { projectId, projectName } = useProjectBreadcrumb(submissionId);
const breadcrumbItems = computed(() => [
  { label: "Dashboard", to: "/dashboard" },
  ...(projectId.value && projectName.value ? [{ label: projectName.value, to: `/projects/${projectId.value}` }] : []),
  { label: "Analysis Results", to: `/analyses/${analysisId}/results` },
  { label: "Diagnostic Report" },
]);

async function loadReport() {
  loading.value = true;
  try {
    report.value = await request<ReportDTO>(`/reports/${analysisId}`);
  } catch {
    report.value = null;
  } finally {
    loading.value = false;
  }
}

async function loadBreadcrumbContext() {
  try {
    const analysis = await request<{ submissionId: string }>(`/analyses/${analysisId}`);
    submissionId.value = analysis.submissionId;
  } catch {
    // breadcrumb project link is a nice-to-have - not fetching it is not fatal
  }
}

async function generateReport() {
  error.value = "";
  generating.value = true;
  try {
    await request(`/reports/${analysisId}`, { method: "POST" });
    await loadReport();
  } catch (err) {
    error.value = err instanceof Error ? err.message : "Failed to generate report";
  } finally {
    generating.value = false;
  }
}

onMounted(() => {
  loadReport();
  loadBreadcrumbContext();
});
</script>

<template>
  <div class="max-w-[700px] mx-auto space-y-6">
    <AppBreadcrumbs :items="breadcrumbItems" />
    <div>
      <h1 class="font-display-lg text-display-lg text-on-surface mb-2">Diagnostic Report</h1>
      <p class="text-body-sm text-on-surface-variant">Exportable JSON artifact for analysis {{ analysisId }}</p>
    </div>

    <div class="bg-surface-container border border-outline-variant rounded-xl p-6">
      <div v-if="loading" class="text-body-sm text-on-surface-variant">Loading…</div>

      <div v-else-if="report" class="space-y-4">
        <div class="flex items-center gap-3">
          <span class="material-symbols-outlined text-primary text-[32px]">task_alt</span>
          <div>
            <p class="text-body-md font-medium text-on-surface">Report generated</p>
            <p class="text-code-xs font-code-xs text-on-surface-variant">{{ report.s3Key }}</p>
          </div>
        </div>
        <a
          :href="report.downloadUrl"
          target="_blank"
          rel="noopener"
          class="inline-flex items-center gap-2 bg-primary text-on-primary px-4 py-2 rounded font-label-caps text-label-caps uppercase tracking-wider hover:bg-primary-container transition-all"
        >
          <span class="material-symbols-outlined text-[18px]">download</span>
          Download Report
        </a>
      </div>

      <div v-else class="space-y-4">
        <p class="text-body-sm text-on-surface-variant">No report has been generated for this analysis yet.</p>
        <p v-if="error" class="text-body-sm text-error">{{ error }}</p>
        <button
          :disabled="generating"
          class="bg-primary text-on-primary px-4 py-2 rounded font-label-caps text-label-caps uppercase tracking-wider hover:bg-primary-container transition-all disabled:opacity-60 flex items-center gap-2"
          @click="generateReport"
        >
          <span class="material-symbols-outlined text-[18px]">description</span>
          {{ generating ? "Generating..." : "Generate Report" }}
        </button>
      </div>
    </div>
  </div>
</template>
