<script setup lang="ts">
import { buildPageList, pageRange, PAGE_SIZE_OPTIONS, totalPagesFor } from "~/utils/pagination";

// Numbered pagination with a page-size selector and a "Showing x-y of N" summary. The parent owns the
// state (and the data fetch); this only reports what the user asked for.
const props = withDefaults(
  defineProps<{
    page: number;
    pageSize: number;
    total: number;
    /** Plural noun used in the summary, e.g. "runs". */
    label?: string;
    pageSizes?: readonly number[];
    loading?: boolean;
  }>(),
  { label: "items", pageSizes: () => PAGE_SIZE_OPTIONS, loading: false }
);

const emit = defineEmits<{ "update:page": [number]; "update:pageSize": [number] }>();

const totalPages = computed(() => totalPagesFor(props.total, props.pageSize));
const range = computed(() => pageRange(props.page, props.pageSize, props.total));
const items = computed(() => buildPageList(props.page, totalPages.value));

function go(page: number) {
  if (props.loading || page < 1 || page > totalPages.value || page === props.page) return;
  emit("update:page", page);
}

function onSizeChange(event: Event) {
  emit("update:pageSize", Number((event.target as HTMLSelectElement).value));
}

const buttonBase =
  "inline-flex h-9 min-w-9 items-center justify-center rounded-lg border px-2 text-body-sm transition-colors disabled:cursor-not-allowed disabled:opacity-40";
</script>

<template>
  <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-3 text-body-sm text-on-surface-variant">
    <p aria-live="polite" role="status">
      <template v-if="total === 0">No {{ label }}</template>
      <template v-else>
        Showing <span class="font-medium text-on-surface">{{ range.from }}–{{ range.to }}</span> of
        <span class="font-medium text-on-surface">{{ total.toLocaleString() }}</span> {{ label }}
      </template>
    </p>

    <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
      <label class="flex items-center gap-2">
        <span class="hidden sm:inline">Rows per page</span>
        <select
          :value="pageSize"
          :disabled="loading"
          aria-label="Rows per page"
          class="h-9 rounded-lg border border-outline-variant bg-surface-container px-2 text-on-surface outline-none focus:border-primary disabled:opacity-60"
          @change="onSizeChange"
        >
          <option v-for="size in pageSizes" :key="size" :value="size">{{ size }}</option>
        </select>
      </label>

      <nav v-if="totalPages > 1" aria-label="Pagination" class="flex items-center gap-1">
        <button type="button" :class="[buttonBase, 'border-outline-variant hover:bg-surface-container-high']" :disabled="loading || page <= 1" aria-label="Previous page" @click="go(page - 1)">
          <span class="material-symbols-outlined text-[18px]">chevron_left</span>
        </button>
        <template v-for="item in items" :key="item">
          <span v-if="typeof item === 'string'" class="px-1 text-on-surface-variant" aria-hidden="true">…</span>
          <button
            v-else
            type="button"
            :class="[buttonBase, item === page ? 'border-primary bg-primary text-on-primary font-semibold' : 'border-outline-variant text-on-surface hover:bg-surface-container-high']"
            :aria-label="`Page ${item}`"
            :aria-current="item === page ? 'page' : undefined"
            :disabled="loading"
            @click="go(item)"
          >
            {{ item }}
          </button>
        </template>
        <button type="button" :class="[buttonBase, 'border-outline-variant hover:bg-surface-container-high']" :disabled="loading || page >= totalPages" aria-label="Next page" @click="go(page + 1)">
          <span class="material-symbols-outlined text-[18px]">chevron_right</span>
        </button>
      </nav>
    </div>
  </div>
</template>
