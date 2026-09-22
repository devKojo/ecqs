<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });
useHead({ title: "Workspace History | ECQS" });

interface RunSummary {
  id: string;
  kind: "static" | "dynamic" | "compare" | "refactor";
  sourceAFilename: string;
  sourceBFilename: string | null;
  createdAt: string;
}

const { request } = useApi();

const runs = ref<RunSummary[]>([]);
const loading = ref(true);
const error = ref("");
const kindFilter = ref<"" | RunSummary["kind"]>("");
const deletingId = ref<string | null>(null);
const confirmingId = ref<string | null>(null);

const KIND_LABELS: Record<RunSummary["kind"], string> = {
  static: "Static Analysis",
  dynamic: "Dynamic Analysis",
  compare: "Comparison",
  refactor: "Refactor Suggestion",
};

const KIND_ICONS: Record<RunSummary["kind"], string> = {
  static: "analytics",
  dynamic: "query_stats",
  compare: "compare_arrows",
  refactor: "auto_fix_high",
};

async function load() {
  loading.value = true;
  error.value = "";
  try {
    runs.value = await request<RunSummary[]>("/workspace-history", {
      query: kindFilter.value ? { kind: kindFilter.value } : undefined,
    });
  } catch (err) {
    error.value = err instanceof Error ? err.message : "Failed to load workspace history";
  } finally {
    loading.value = false;
  }
}

onMounted(load);
watch(kindFilter, load);

async function deleteRun(id: string) {
  deletingId.value = id;
  try {
    await request(`/workspace-history/${id}`, { method: "DELETE" });
    runs.value = runs.value.filter((r) => r.id !== id);
  } catch (err) {
    error.value = err instanceof Error ? err.message : "Failed to delete workspace run";
  } finally {
    deletingId.value = null;
    confirmingId.value = null;
  }
}
</script>

<template>
  <div class="max-w-[900px] mx-auto space-y-6">
    <div class="flex items-start justify-between gap-4">
      <div>
        <h1 class="font-display-lg text-display-lg text-on-surface mb-1">Workspace History</h1>
        <p class="text-body-sm text-on-surface-variant">Every static, dynamic, comparison, and refactor run from the Code Comparison Workspace is auto-saved here.</p>
      </div>
      <NuxtLink
        to="/workspace/compare"
        class="shrink-0 px-3 py-2 rounded-lg border border-outline-variant text-on-surface-variant hover:bg-surface-container-high transition-colors flex items-center gap-2 text-body-sm font-medium"
      >
        <span class="material-symbols-outlined text-[18px]">arrow_back</span>
        Back to Workspace
      </NuxtLink>
    </div>

    <div class="flex items-center gap-2">
      <span class="font-label-caps text-label-caps text-on-surface-variant uppercase tracking-wider">Filter:</span>
      <select v-model="kindFilter" class="bg-surface-container border border-outline-variant rounded px-3 py-1.5 text-body-sm text-on-surface outline-none">
        <option value="">All types</option>
        <option value="static">Static Analysis</option>
        <option value="dynamic">Dynamic Analysis</option>
        <option value="compare">Comparison</option>
        <option value="refactor">Refactor Suggestion</option>
      </select>
    </div>

    <ErrorTerminal v-if="error" :message="error" />

    <div v-if="loading" class="text-body-sm text-on-surface-variant">Loading…</div>

    <div v-else-if="runs.length === 0" class="bg-surface-container border border-outline-variant rounded-xl p-8 text-center">
      <p class="text-body-sm text-on-surface-variant">No workspace runs yet. Run a static/dynamic analysis, comparison, or refactor from the Workspace to see it here.</p>
    </div>

    <div v-else class="bg-surface-container-lowest border border-outline-variant rounded-xl overflow-hidden">
      <table class="w-full text-left">
        <thead>
          <tr class="bg-surface-container text-secondary font-label-caps text-label-caps uppercase tracking-wider">
            <th class="p-3 pl-4">Type</th>
            <th class="p-3">Source(s)</th>
            <th class="p-3">When</th>
            <th class="p-3 pr-4 text-right">Action</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-outline-variant">
          <tr v-for="run in runs" :key="run.id" class="hover:bg-surface-container-low transition-colors">
            <td class="p-3 pl-4">
              <span class="flex items-center gap-2 text-body-sm text-on-surface">
                <span class="material-symbols-outlined text-[18px] text-primary">{{ KIND_ICONS[run.kind] }}</span>
                {{ KIND_LABELS[run.kind] }}
              </span>
            </td>
            <td class="p-3 font-code-sm text-code-sm text-on-surface-variant">
              {{ run.sourceAFilename }}<span v-if="run.sourceBFilename"> · {{ run.sourceBFilename }}</span>
            </td>
            <td class="p-3 text-body-sm text-on-surface-variant">{{ new Date(run.createdAt).toLocaleString() }}</td>
            <td class="p-3 pr-4 text-right">
              <div class="flex items-center justify-end gap-3">
                <template v-if="confirmingId === run.id">
                  <span class="text-body-sm text-on-surface-variant">Delete this run?</span>
                  <button
                    :disabled="deletingId === run.id"
                    class="text-label-caps font-label-caps text-error hover:underline disabled:opacity-60"
                    @click="deleteRun(run.id)"
                  >
                    {{ deletingId === run.id ? "Deleting…" : "Confirm" }}
                  </button>
                  <button class="text-label-caps font-label-caps text-on-surface-variant hover:underline" @click="confirmingId = null">Cancel</button>
                </template>
                <template v-else>
                  <NuxtLink :to="`/workspace/history/${run.id}`" class="text-primary hover:underline text-label-caps font-label-caps">View</NuxtLink>
                  <button class="text-label-caps font-label-caps text-error hover:underline" @click="confirmingId = run.id">Delete</button>
                </template>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
