<script setup lang="ts">
import type { SelectOption } from "~/types/ui";
import { clampPage, DEFAULT_PAGE_SIZE, PAGE_SIZE_OPTIONS, queryInt } from "~/utils/pagination";

definePageMeta({ middleware: "auth", layout: "app" });
useHead({ title: "Workspace History | ECQS" });

type RunKind = "static" | "dynamic" | "compare" | "refactor";

interface RunSummary {
  id: string;
  kind: RunKind;
  sourceAFilename: string;
  sourceBFilename: string | null;
  createdAt: string;
  deletedAt: string | null;
}

interface RunPage {
  items: RunSummary[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

interface Analytics {
  totalRuns: number;
  byKind: Record<RunKind, number>;
}

const { request } = useApi();
const route = useRoute();
const router = useRouter();
const toast = useToast();

const KINDS: RunKind[] = ["static", "dynamic", "compare", "refactor"];
const KIND_LABELS: Record<RunKind, string> = {
  static: "Static Analysis",
  dynamic: "Dynamic Analysis",
  compare: "Comparison",
  refactor: "Refactor Suggestion",
};
const KIND_ICONS: Record<RunKind, string> = {
  static: "analytics",
  dynamic: "query_stats",
  compare: "compare_arrows",
  refactor: "auto_fix_high",
};

// ---- state (page, size and filters live in the URL so a refresh or shared link keeps the view) ----
function kindFromQuery(): "" | RunKind {
  const k = Array.isArray(route.query.kind) ? route.query.kind[0] : route.query.kind;
  return KINDS.includes(k as RunKind) ? (k as RunKind) : "";
}
function sizeFromQuery(): number {
  const size = queryInt(route.query.size, DEFAULT_PAGE_SIZE);
  return (PAGE_SIZE_OPTIONS as readonly number[]).includes(size) ? size : DEFAULT_PAGE_SIZE;
}

const page = ref(queryInt(route.query.page, 1));
const pageSize = ref(sizeFromQuery());
const kindFilter = ref<"" | RunKind>(kindFromQuery());
const showDeleted = ref(route.query.deleted === "true");

const runs = ref<RunSummary[]>([]);
const total = ref(0);
const loading = ref(true); // first load / filter change: show the skeleton
const refreshing = ref(false); // after a delete/restore: keep the table, dim it
const error = ref("");
const busyId = ref<string | null>(null);
const purgeTarget = ref<RunSummary | null>(null);
const kindCounts = ref<Record<RunKind, number> | null>(null);

// How long the "Deleted - Undo" toast stays up after a delete.
const UNDO_WINDOW_MS = 8000;

const kindOptions = computed<SelectOption<"" | RunKind>[]>(() => [
  { value: "", label: !showDeleted.value && kindCounts.value ? `All types (${Object.values(kindCounts.value).reduce((a, b) => a + b, 0)})` : "All types" },
  ...KINDS.map((k) => ({ value: k, label: !showDeleted.value && kindCounts.value ? `${KIND_LABELS[k]} (${kindCounts.value[k]})` : KIND_LABELS[k] })),
]);

function syncUrl() {
  router.replace({
    query: {
      ...(page.value > 1 ? { page: String(page.value) } : {}),
      ...(pageSize.value !== DEFAULT_PAGE_SIZE ? { size: String(pageSize.value) } : {}),
      ...(kindFilter.value ? { kind: kindFilter.value } : {}),
      ...(showDeleted.value ? { deleted: "true" } : {}),
    },
  });
}

// ---- loading ----
// Bumped on every request so a slow response for an old page or filter can't overwrite a newer one.
let loadSeq = 0;

async function load(options: { silent?: boolean } = {}) {
  const seq = ++loadSeq;
  if (options.silent) refreshing.value = true;
  else loading.value = true;
  error.value = "";
  try {
    const result = await request<RunPage>("/workspace-history/page", {
      query: {
        page: page.value,
        pageSize: pageSize.value,
        ...(kindFilter.value ? { kind: kindFilter.value } : {}),
        ...(showDeleted.value ? { deleted: "true" } : {}),
      },
    });
    if (seq !== loadSeq) return;
    // A stale link or a deleted last row can leave us past the end: jump to the real last page.
    if (result.items.length === 0 && result.total > 0 && page.value > result.totalPages) {
      page.value = clampPage(page.value, result.totalPages);
      syncUrl();
      return load(options);
    }
    runs.value = result.items;
    total.value = result.total;
  } catch (err) {
    if (seq !== loadSeq) return;
    error.value = err instanceof Error ? err.message : "Failed to load workspace history";
  } finally {
    if (seq === loadSeq) {
      loading.value = false;
      refreshing.value = false;
    }
  }
}

// Per-type counts for the filter. A failure just means the counts are left out.
async function loadKindCounts() {
  try {
    kindCounts.value = (await request<Analytics>("/workspace-history/analytics")).byKind;
  } catch {
    kindCounts.value = null;
  }
}

onMounted(() => {
  load();
  loadKindCounts();
});

function setPage(next: number) {
  page.value = next;
  syncUrl();
  load({ silent: true });
}

function setPageSize(next: number) {
  pageSize.value = next;
  page.value = 1;
  syncUrl();
  load({ silent: true });
}

watch([kindFilter, showDeleted], () => {
  purgeTarget.value = null;
  page.value = 1;
  syncUrl();
  load();
});

function openInWorkspace(id: string) {
  return navigateTo({ path: "/workspace/compare", query: { run: id } });
}

async function deleteRun(run: RunSummary) {
  busyId.value = run.id;
  try {
    await request(`/workspace-history/${run.id}`, { method: "DELETE" });
    toast.push(`Deleted ${KIND_LABELS[run.kind].toLowerCase()} · ${run.sourceAFilename}`, {
      actionLabel: "Undo",
      onAction: () => restoreRun(run.id),
      duration: UNDO_WINDOW_MS,
    });
    await Promise.all([load({ silent: true }), loadKindCounts()]);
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
    toast.push("Run restored", { tone: "success", duration: 3000 });
    await Promise.all([load({ silent: true }), loadKindCounts()]);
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
    toast.push("Run permanently deleted", { tone: "success", duration: 3000 });
    await Promise.all([load({ silent: true }), loadKindCounts()]);
  } catch (err) {
    toast.push(err instanceof Error ? err.message : "Failed to permanently delete workspace run", { tone: "error" });
  } finally {
    busyId.value = null;
    purgeTarget.value = null;
  }
}

const whenOf = (run: RunSummary) => new Date((showDeleted.value ? run.deletedAt : null) ?? run.createdAt).toLocaleString();
</script>

<template>
  <div class="mx-auto max-w-5xl space-y-6">
    <div class="flex flex-wrap items-start justify-between gap-4">
      <div class="min-w-0">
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
          :options="kindOptions"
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
      <ListCount v-if="!loading && !error" :count="total" :label="showDeleted ? 'deleted runs' : 'runs'" :singular="showDeleted ? 'deleted run' : 'run'" :filtered="Boolean(kindFilter)" />
    </div>

    <div v-if="error" class="flex flex-wrap items-center gap-3" role="alert">
      <ErrorTerminal class="min-w-0 flex-1" :message="error" />
      <button class="shrink-0 px-3 py-2 rounded-lg border border-outline-variant text-body-sm font-medium text-on-surface hover:bg-surface-container-high" @click="load()">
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
        {{
          showDeleted
            ? "No deleted runs."
            : kindFilter
              ? `No ${KIND_LABELS[kindFilter].toLowerCase()} runs yet.`
              : "No workspace runs yet. Run a static/dynamic analysis, comparison, or refactor from the Workspace to see it here."
        }}
      </p>
    </div>

    <div v-else-if="runs.length" class="bg-surface-container-lowest border border-outline-variant rounded-xl overflow-hidden transition-opacity" :class="refreshing ? 'opacity-60' : ''" :aria-busy="refreshing">
      <!-- Tablet and desktop: table -->
      <table class="hidden w-full text-left md:table">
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
            <td class="p-3 text-body-sm text-on-surface-variant">{{ whenOf(run) }}</td>
            <td class="p-3 pr-4 text-right" @click.stop>
              <div class="flex items-center justify-end gap-3">
                <template v-if="showDeleted">
                  <button :disabled="busyId === run.id" class="text-primary hover:underline text-label-caps font-label-caps disabled:opacity-60" @click="restoreRun(run.id)">
                    {{ busyId === run.id ? "Restoring…" : "Restore" }}
                  </button>
                  <button class="text-label-caps font-label-caps text-error hover:underline" @click="purgeTarget = run">Delete forever</button>
                </template>
                <template v-else>
                  <NuxtLink :to="`/workspace/history/${run.id}`" class="text-primary hover:underline text-label-caps font-label-caps">View</NuxtLink>
                  <button :disabled="busyId === run.id" class="text-label-caps font-label-caps text-error hover:underline disabled:opacity-60" @click="deleteRun(run)">
                    {{ busyId === run.id ? "Deleting…" : "Delete" }}
                  </button>
                </template>
              </div>
            </td>
          </tr>
        </tbody>
      </table>

      <!-- Phone: one card per run -->
      <ul class="divide-y divide-outline-variant md:hidden">
        <li v-for="run in runs" :key="run.id" class="space-y-2 p-4">
          <div class="flex items-start justify-between gap-3">
            <span class="flex items-center gap-2 text-body-sm font-medium text-on-surface">
              <span class="material-symbols-outlined text-[18px] text-primary">{{ KIND_ICONS[run.kind] }}</span>
              {{ KIND_LABELS[run.kind] }}
            </span>
            <span class="shrink-0 text-[12px] text-on-surface-variant">{{ whenOf(run) }}</span>
          </div>
          <p class="break-all font-code-sm text-code-sm text-on-surface-variant">{{ run.sourceAFilename }}<span v-if="run.sourceBFilename"> · {{ run.sourceBFilename }}</span></p>
          <div class="flex flex-wrap items-center gap-2 pt-1">
            <template v-if="showDeleted">
              <button :disabled="busyId === run.id" class="min-h-10 rounded-lg border border-outline-variant px-3 text-body-sm text-primary disabled:opacity-60" @click="restoreRun(run.id)">
                {{ busyId === run.id ? "Restoring…" : "Restore" }}
              </button>
              <button class="min-h-10 rounded-lg border border-error px-3 text-body-sm text-error" @click="purgeTarget = run">Delete forever</button>
            </template>
            <template v-else>
              <button class="min-h-10 rounded-lg border border-outline-variant px-3 text-body-sm text-primary" @click="openInWorkspace(run.id)">Open in workspace</button>
              <NuxtLink :to="`/workspace/history/${run.id}`" class="inline-flex min-h-10 items-center rounded-lg border border-outline-variant px-3 text-body-sm text-primary">View</NuxtLink>
              <button :disabled="busyId === run.id" class="min-h-10 rounded-lg border border-error px-3 text-body-sm text-error disabled:opacity-60" @click="deleteRun(run)">
                {{ busyId === run.id ? "Deleting…" : "Delete" }}
              </button>
            </template>
          </div>
        </li>
      </ul>

      <div class="border-t border-outline-variant">
        <AppPagination :page="page" :page-size="pageSize" :total="total" :label="showDeleted ? 'deleted runs' : 'runs'" :loading="refreshing" @update:page="setPage" @update:page-size="setPageSize" />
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
