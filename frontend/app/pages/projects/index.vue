<script setup lang="ts">
definePageMeta({ middleware: ["auth", "repo-analysis-enabled"], layout: "app" });
useHead({ title: "Projects | ECQS" });

interface ProjectDTO {
  id: string;
  name: string;
  ownerId: string;
  createdAt: string;
}

const auth = useAuthStore();
const { request } = useApi();

const projects = ref<ProjectDTO[]>([]);
const loading = ref(true);
const newProjectName = ref("");
const creating = ref(false);
const error = ref("");

async function load() {
  loading.value = true;
  try {
    projects.value = await request<ProjectDTO[]>("/projects", { query: { ownerId: auth.user?.id } });
  } finally {
    loading.value = false;
  }
}

async function createProject() {
  if (!newProjectName.value.trim()) return;
  error.value = "";
  creating.value = true;
  try {
    await request("/projects", { method: "POST", body: { name: newProjectName.value, ownerId: auth.user?.id } });
    newProjectName.value = "";
    await load();
  } catch (err) {
    error.value = err instanceof Error ? err.message : "Failed to create project";
  } finally {
    creating.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="max-w-[1000px] mx-auto space-y-6">
    <AppBreadcrumbs :items="[{ label: 'Dashboard', to: '/dashboard' }, { label: 'Projects' }]" />
    <div class="flex items-center justify-between">
      <div>
        <h1 class="font-display-lg text-display-lg text-on-surface mb-2">Projects</h1>
        <p class="text-body-sm text-on-surface-variant">Manage the projects submitted for code quality analysis.</p>
      </div>
    </div>

    <div class="bg-surface-container border border-outline-variant rounded p-md">
      <form class="flex gap-3" @submit.prevent="createProject">
        <input
          v-model="newProjectName"
          type="text"
          placeholder="New project name"
          required
          class="flex-1 bg-surface border border-outline-variant rounded px-3 py-2 text-body-sm input-field outline-none text-on-surface placeholder:text-outline-variant"
        >
        <button
          type="submit"
          :disabled="creating"
          class="bg-primary text-on-primary px-4 py-2 rounded font-label-caps text-label-caps uppercase tracking-wider hover:bg-primary-container transition-all disabled:opacity-60"
        >
          {{ creating ? "Creating..." : "Create Project" }}
        </button>
      </form>
      <p v-if="error" class="text-body-sm text-error mt-2">{{ error }}</p>
    </div>

    <div class="bg-surface-container border border-outline-variant rounded overflow-hidden">
      <div v-if="loading" class="p-md text-center text-body-sm text-on-surface-variant">Loading…</div>
      <div v-else-if="projects.length === 0" class="p-md text-center text-body-sm text-on-surface-variant">No projects yet. Create one above.</div>
      <ul v-else class="divide-y divide-outline-variant">
        <li v-for="project in projects" :key="project.id">
          <NuxtLink :to="`/projects/${project.id}`" class="flex items-center justify-between px-md py-3 hover:bg-surface-container-high transition-colors">
            <div class="flex items-center gap-3">
              <span class="material-symbols-outlined text-on-surface-variant text-[20px]">folder_special</span>
              <span class="text-body-sm font-medium text-on-surface">{{ project.name }}</span>
            </div>
            <span class="text-code-xs font-code-xs text-on-surface-variant">{{ new Date(project.createdAt).toLocaleDateString() }}</span>
          </NuxtLink>
        </li>
      </ul>
    </div>
  </div>
</template>
