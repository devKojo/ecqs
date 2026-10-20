<script setup lang="ts">
definePageMeta({ middleware: ["auth", "repo-analysis-enabled"], layout: "app" });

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

const route = useRoute();
const { request } = useApi();

const project = ref<ProjectDTO | null>(null);
const submissions = ref<SubmissionDTO[]>([]);
const loading = ref(true);
const notFound = ref(false);

function statusBadgeClass(status: string | null) {
  switch (status) {
    case "ANALYSIS_COMPLETE":
    case "COMPLETED":
      return "border-primary-container bg-primary-container/10 text-primary";
    case "FAILED":
      return "border-error text-error bg-error/10";
    default:
      return "border-secondary-container bg-secondary-container/10 text-secondary";
  }
}

async function load() {
  loading.value = true;
  try {
    const id = route.params.id as string;
    project.value = await request<ProjectDTO>(`/projects/${id}`);
    submissions.value = await request<SubmissionDTO[]>("/submissions", { query: { projectId: id } });
  } catch {
    notFound.value = true;
  } finally {
    loading.value = false;
  }
}

onMounted(load);

useHead({ title: computed(() => (project.value ? `${project.value.name} | ECQS` : "Project | ECQS")) });
</script>

<template>
  <div class="max-w-[1000px] mx-auto space-y-6">
    <div v-if="loading" class="text-body-sm text-on-surface-variant">Loading…</div>
    <div v-else-if="notFound" class="text-body-sm text-error">Project not found.</div>
    <template v-else-if="project">
      <AppBreadcrumbs :items="[{ label: 'Dashboard', to: '/dashboard' }, { label: 'Projects', to: '/projects' }, { label: project.name }]" />
      <div class="flex items-center justify-between">
        <div>
          <h1 class="font-display-lg text-display-lg text-on-surface mb-2">{{ project.name }}</h1>
          <p class="text-body-sm text-on-surface-variant">Created {{ new Date(project.createdAt).toLocaleDateString() }}</p>
        </div>
        <NuxtLink
          :to="`/submissions/new?projectId=${project.id}`"
          class="bg-primary text-on-primary px-4 py-2 rounded font-label-caps text-label-caps uppercase tracking-wider hover:bg-primary-container transition-all flex items-center gap-2"
        >
          <span class="material-symbols-outlined text-[16px]">add</span>
          New Submission
        </NuxtLink>
      </div>

      <div class="bg-surface-container border border-outline-variant rounded overflow-hidden">
        <div class="px-md py-sm border-b border-outline-variant bg-surface-container-highest">
          <h2 class="flex flex-wrap items-center gap-2 font-headline-md text-headline-md text-on-surface">
            Submissions
            <ListCount :count="submissions.length" label="submissions" singular="submission" />
          </h2>
        </div>
        <div v-if="submissions.length === 0" class="p-md text-center text-body-sm text-on-surface-variant">No submissions yet.</div>
        <div v-else class="overflow-x-auto">
        <table class="w-full min-w-[32rem] text-left border-collapse">
          <thead>
            <tr class="border-b border-outline-variant bg-surface-container-low">
              <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant">Source</th>
              <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant w-32">Date</th>
              <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant w-40">Status</th>
              <th class="px-md py-2 text-label-caps font-label-caps text-on-surface-variant w-24 text-right">Actions</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-outline-variant bg-surface">
            <tr v-for="submission in submissions" :key="submission.id" class="hover:bg-surface-container transition-colors group">
              <td class="px-md py-3 font-code-xs text-code-xs text-on-surface truncate max-w-[300px]">{{ submission.sourceUrl }}</td>
              <td class="px-md py-3 text-code-xs font-code-xs text-on-surface-variant">{{ new Date(submission.createdAt).toLocaleDateString() }}</td>
              <td class="px-md py-3">
                <span class="inline-flex items-center px-1.5 py-0.5 border text-[10px] font-bold uppercase rounded" :class="statusBadgeClass(submission.status)">{{ submission.status ?? "UNKNOWN" }}</span>
              </td>
              <td class="px-md py-3 text-right">
                <NuxtLink v-if="submission.analysisId" :to="`/analyses/${submission.analysisId}/status`" class="text-primary hover:text-primary-fixed text-label-caps font-label-caps">View</NuxtLink>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      </div>
    </template>
  </div>
</template>
