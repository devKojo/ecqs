<script setup lang="ts">
definePageMeta({ middleware: ["auth", "repo-analysis-enabled"], layout: "app" });
useHead({ title: "New Analysis | ECQS" });

interface ProjectDTO {
  id: string;
  name: string;
}

interface SubmissionDTO {
  id: string;
  analysisId: string | null;
}

const { request } = useApi();
const route = useRoute();

const projects = ref<ProjectDTO[]>([]);
const projectId = ref((route.query.projectId as string) || "");
const sourceUrl = ref("");
const loading = ref(false);
const error = ref("");

async function loadProjects() {
  // The backend derives the owner from the authenticated request's token.
  projects.value = await request<ProjectDTO[]>("/projects");
  if (!projectId.value && projects.value.length > 0) projectId.value = projects.value[0]!.id;
}

async function submit() {
  error.value = "";
  loading.value = true;
  try {
    const submission = await request<SubmissionDTO>("/submissions", {
      method: "POST",
      body: { projectId: projectId.value, sourceUrl: sourceUrl.value },
    });
    await navigateTo(`/analyses/${submission.analysisId}/status`);
  } catch (err) {
    error.value = err instanceof Error ? err.message : "Failed to submit";
  } finally {
    loading.value = false;
  }
}

onMounted(loadProjects);
</script>

<template>
  <div class="max-w-[600px] mx-auto">
    <AppBreadcrumbs :items="[{ label: 'Dashboard', to: '/dashboard' }, { label: 'New Analysis' }]" />
    <h1 class="font-display-lg text-display-lg text-on-surface mb-2">New Analysis</h1>
    <p class="text-body-sm text-on-surface-variant mb-6">Submit a public Git repository for static, dynamic, and AI-based code quality analysis.</p>

    <div class="bg-surface-container border border-outline-variant rounded p-md">
      <form class="flex flex-col gap-5" @submit.prevent="submit">
        <div v-if="error" class="text-body-sm text-error bg-error-container/20 border border-error rounded px-3 py-2">{{ error }}</div>

        <div class="flex flex-col gap-1.5">
          <label class="font-label-caps text-label-caps text-on-surface-variant uppercase" for="project">Project</label>
          <select
            id="project"
            v-model="projectId"
            required
            class="w-full px-3 py-2.5 bg-surface border border-outline-variant rounded-lg font-body-md text-body-md input-field transition-all text-on-surface"
          >
            <option v-if="projects.length === 0" value="" disabled>No projects — create one first</option>
            <option v-for="project in projects" :key="project.id" :value="project.id">{{ project.name }}</option>
          </select>
        </div>

        <div class="flex flex-col gap-1.5">
          <label class="font-label-caps text-label-caps text-on-surface-variant uppercase" for="sourceUrl">Repository URL</label>
          <input
            id="sourceUrl"
            v-model="sourceUrl"
            type="url"
            required
            placeholder="https://github.com/org/repo.git"
            class="w-full px-3 py-2.5 bg-surface border border-outline-variant rounded-lg font-body-md text-body-md input-field transition-all text-on-surface"
          >
        </div>

        <button
          type="submit"
          :disabled="loading || !projectId"
          class="w-full py-3 bg-primary text-on-primary font-label-caps text-label-caps uppercase tracking-wider rounded-lg hover:bg-primary-container active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:opacity-60"
        >
          {{ loading ? "Submitting..." : "Start Analysis" }}
          <span class="material-symbols-outlined" style="font-size: 18px">rocket_launch</span>
        </button>
      </form>
    </div>
  </div>
</template>
