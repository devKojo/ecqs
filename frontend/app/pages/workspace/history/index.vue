<script setup lang="ts">
import type { SelectOption } from "~/types/ui";

definePageMeta({ middleware: "auth", layout: "app" });
useHead({ title: "Workspace History | ECQS" });

interface RunSummary {
  id: string;
  kind: "static" | "dynamic" | "compare" | "refactor";
  sourceAFilename: string;
  sourceBFilename: string | null;
  createdAt: string;
  deletedAt: string | null;
}

const { request } = useApi();

const runs = ref<RunSummary[]>([]);
const loading = ref(true);
const loadingMore = ref(false);
const hasMore = ref(false);
const error = ref("");
const kindFilter = ref<"" | RunSummary["kind"]>("");
const showDeleted = ref(false);
const busyId = ref<string | null>(null);
const purgeTarget = ref<RunSummary | null>(null);
const toast = useToast();

// How long the "Deleted - Undo" toast stays up after a delete.
const UNDO_WINDOW_MS = 8000;

const KIND_OPTIONS: SelectOption<"" | RunSummary["kind"]>[] = [
  { value: "", label: "All types" },
  { value: "static", label: "Static Analysis" },
  { value: "dynamic", label: "Dynamic Analysis" },
  { value: "compare", label: "Comparison" },
  { value: "refactor", label: "Refactor Suggestion" },
];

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

const PAGE_SIZE = 50;
// Bumped on every (re)load so a slow response for an old filter can't overwrite a newer one.
let loadSeq = 0;

async function fetchPage(offset: number) {
  return request<RunSummary[]>("/workspace-history", {
    query: {
      limit: PAGE_SIZE,
      ...(offset ? { offset } : {}),
      ...(kindFilter.value ? { kind: kindFilter.value } : {}),
      ...(showDeleted.value ? { deleted: "true" } : {}),
    },
  });
}

async function load() {
  const seq = ++loadSeq;
  loading.value = true;
  error.value = "";
  try {
    const page = await fetchPage(0);
    if (seq !== loadSeq) return;
    runs.value = page;
    hasMore.value = page.length === PAGE_SIZE;
  } catch (err) {
    if (seq !== loadSeq) return;
    error.value = err instanceof Error ? err.message : "Failed to load workspace history";
  } finally {
    if (seq === loadSeq) loading.value = false;
  }
}

async function loadMore() {
  const seq = loadSeq;
  loadingMore.value = true;
  try {
    const page = await fetchPage(runs.value.length);
    if (seq !== loadSeq) return;
    const known = new Set(runs.value.map((r) => r.id));
    runs.value = [...runs.value, ...page.filter((r) => !known.has(r.id))];
    hasMore.value = page.length === PAGE_SIZE;
  } catch (err) {
    toast.push(err instanceof Error ? err.message : "Couldn't load more runs", { tone: "error" });
  } finally {
    loadingMore.value = false;
  }
}

onMounted(load);
watch([kindFilter, showDeleted], () => {
  purgeTarget.value = null;
  load();
});

function openInWorkspace(id: string) {
  return navigateTo({ path: "/workspace/compare", query: { run: id } });
}

async function deleteRun(run: RunSummary) {
  busyId.value = run.id;
  try {
    await request(`/workspace-history/${run.id}`, { method: "DELETE" });
    runs.value = runs.value.filter((r) => r.id !== run.id);
    toast.push(`Deleted ${KIND_LABELS[run.kind].toLowerCase()} · ${run.sourceAFilename}`, {
      actionLabel: "Undo",
      onAction: () => restoreRun(run.id),
      duration: UNDO_WINDOW_MS,
    });
  } catch (err) {
    toast.push(err instanceof Error ? err.message : "Failed to delete workspace run", { tone: "error" });
  } finally {
    busyId.value = null;
  }
}

async function restoreRun(id: string) {
  busyId.value = id;
  try {
    await request(`/workspace-history/${id}/restore`, { method: "POST" });
    runs.value = runs.value.filter((r) => r.id !== id);
    toast.push("Run restored", { tone: "success", duration: 3000 });
    // Restored from the toast while viewing live runs: bring it back into the list.
    if (!showDeleted.value) await load();
  } catch (err) {
    toast.push(err instanceof Error ? err.message : "Failed to restore workspace run", { tone: "error" });
  } finally {
    busyId.value = null;
  }
}

async function purgeRun() {
  const target = purgeTarget.value;
  if (!target) return;
  busyId.value = target.id;
  try {
    await request(`/workspace-history/${target.id}/permanent`, { method: "DELETE" });
    runs.value = runs.value.filter((r) => r.id !== target.id);
    toast.push("Run permanently deleted", { tone: "success", duration: 3000 });
  } catch (err) {
    toast.push(err instanceof Error ? err.message : "Failed to permanently delete workspace run", { tone: "error" });
  } finally {
    busyId.value = null;
    purgeTarget.value = null;
  }
}
</script>

<template>
  <div class="max-w-[900px] mx-auto space-y-6">
    <div class="flex items-start justify-between gap-4">
      <div>
        <h1 class="font-display-lg text-display-lg text-on-surface mb-1">Workspace History</h1>
        <p class="text-body-sm text-on-surface-variant">
          Every static, dynamic, comparison, and refactor run is auto-saved here. Click a run to reopen its code in the workspace.
        </p>
      </div>
      <NuxtLink
        to="/workspace/compare"
        class="shrink-0 px-3 py-2 rounded-lg border border-outline-variant text-on-surface-variant hover:bg-surface-container-high transition-colors flex items-center gap-2 text-body-sm font-medium"
      >
        <span class="material-symbols-outlined text-[18px]">arrow_back</span>
        Back to Workspace
      </NuxtLink>
    </div>

    <div class="flex flex-wrap items-center gap-3">
      <div class="flex items-center gap-2">
        <span class="font-label-caps text-label-caps text-on-surface-variant uppercase tracking-wider">Filter:</span>
        <AppSelect
          v-model="kindFilter"
          :options="KIND_OPTIONS"
          aria-label="Filter by run type"
          button-class="rounded-lg border border-outline-variant bg-surface-container px-3 py-1.5 hover:bg-surface-container-high"
        />
      </div>
      <div class="flex rounded-lg border border-outline-variant overflow-hidden text-body-sm">
        <button
          class="px-3 py-1.5 transition-colors"
          :class="!showDeleted ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:bg-surface-container-high'"
          @click="showDeleted = false"
        >
          Runs
        </button>
        <button
          class="px-3 py-1.5 flex items-center gap-1 transition-colors"
          :class="showDeleted ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:bg-surface-container-high'"
          @click="showDeleted = true"
        >
          <span class="material-symbols-outlined text-[16px]">delete</span>
          Recently deleted
        </button>
      </div>
    </div>

    <div v-if="error" class="flex items-center gap-3" role="alert">
      <ErrorTerminal class="flex-1" :message="error" />
      <button class="shrink-0 px-3 py-2 rounded-lg border border-outline-variant text-body-sm font-medium text-on-surface hover:bg-surface-container-high" @click="load">
        Try again
      </button>
    </div>

    <div v-if="loading" class="bg-surface-container-lowest border border-outline-variant rounded-xl overflow-hidden" role="status" aria-label="Loading workspace history">
      <div v-for="n in 5" :key="n" class="flex items-center gap-4 p-4 border-b border-outline-variant last:border-b-0 animate-pulse">
        <div class="h-4 w-36 rounded bg-surface-container-highest" />
        <div class="h-4 w-24 rounded bg-surface-container-highest" />
        <div class="h-4 w-40 rounded bg-surface-container-highest ml-auto" />
      </div>
    </div>

    <div v-else-if="runs.length === 0 && !error" class="bg-surface-container border border-outline-variant rounded-xl p-8 text-center">
      <p class="text-body-sm text-on-surface-variant">
        {{ showDeleted ? "No deleted runs." : "No workspace runs yet. Run a static/dynamic analysis, comparison, or refactor from the Workspace to see it here." }}
      </p>
    </div>

    <div v-else-if="runs.length" class="bg-surface-container-lowest border border-outline-variant rounded-xl overflow-hidden">
      <table class="w-full text-left">
        <thead>
          <tr class="bg-surface-container text-secondary font-label-caps text-label-caps uppercase tracking-wider">
            <th class="p-3 pl-4">Type</th>
            <th class="p-3">Source(s)</th>
            <th class="p-3">{{ showDeleted ? "Deleted" : "When" }}</th>
            <th class="p-3 pr-4 text-right">Action</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-outline-variant">
          <tr
            v-for="run in runs"
            :key="run.id"
            class="hover:bg-surface-container-low transition-colors"
            :class="showDeleted ? '' : 'cursor-pointer'"
            @click="showDeleted ? undefined : openInWorkspace(run.id)"
          >
            <td class="p-3 pl-4">
              <span class="flex items-center gap-2 text-body-sm text-on-surface">
                <span class="material-symbols-outlined text-[18px] text-primary">{{ KIND_ICONS[run.kind] }}</span>
                {{ KIND_LABELS[run.kind] }}
              </span>
            </td>
            <td class="p-3 font-code-sm text-code-sm text-on-surface-variant">
              {{ run.sourceAFilename }}<span v-if="run.sourceBFilename"> · {{ run.sourceBFilename }}</span>
            </td>
            <td class="p-3 text-body-sm text-on-surface-variant">{{ new Date((showDeleted ? run.deletedAt : null) ?? run.createdAt).toLocaleString() }}</td>
            <td class="p-3 pr-4 text-right" @click.stop>
              <div class="flex items-center justify-end gap-3">
                <template v-if="showDeleted">
                  <button
                    :disabled="busyId === run.id"
                    class="text-primary hover:underline text-label-caps font-label-caps disabled:opacity-60"
                    @click="restoreRun(run.id)"
                  >
                    {{ busyId === run.id ? "Restoring…" : "Restore" }}
                  </button>
                  <button class="text-label-caps font-label-caps text-error hover:underline" @click="purgeTarget = run">Delete forever</button>
                </template>
                <template v-else>
                  <NuxtLink :to="`/workspace/history/${run.id}`" class="text-primary hover:underline text-label-caps font-label-caps">View</NuxtLink>
                  <button
                    :disabled="busyId === run.id"
                    class="text-label-caps font-label-caps text-error hover:underline disabled:opacity-60"
                    @click="deleteRun(run)"
                  >
                    {{ busyId === run.id ? "Deleting…" : "Delete" }}
                  </button>
                </template>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
      <div v-if="hasMore" class="flex justify-center p-3 border-t border-outline-variant">
        <button :disabled="loadingMore" class="px-4 py-1.5 rounded-lg border border-outline-variant text-body-sm font-medium text-on-surface hover:bg-surface-container-high disabled:opacity-60 flex items-center gap-2" @click="loadMore">
          <span v-if="loadingMore" class="material-symbols-outlined animate-spin text-[16px]">progress_activity</span>
          {{ loadingMore ? "Loading…" : "Load more" }}
        </button>
      </div>
    </div>

    <ConfirmDialog
      :model-value="purgeTarget !== null"
      title="Delete forever?"
      :message="purgeTarget ? `${KIND_LABELS[purgeTarget.kind]} · ${purgeTarget.sourceAFilename} will be permanently removed. This can't be undone.` : ''"
      confirm-label="Delete forever"
      tone="danger"
      :loading="busyId !== null && busyId === purgeTarget?.id"
      @update:model-value="!$event && (purgeTarget = null)"
      @confirm="purgeRun"
    />
  </div>
</template>
