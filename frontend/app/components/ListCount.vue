<script setup lang="ts">
// The count shown above or beside every table listing, so the size of a list is never a guess.
//   <ListCount :count="28" label="runs" />                    -> "28 runs"
//   <ListCount :count="10" :total="137" label="runs" />       -> "Showing 10 of 137 runs"
//   <ListCount :count="3" :total="28" label="runs" filtered /> -> "3 of 28 runs match"
const props = withDefaults(
  defineProps<{
    /** Rows currently listed. */
    count: number;
    /** All rows available (when the list shows only part of them). */
    total?: number;
    /** Plural noun, e.g. "runs". */
    label: string;
    /** Singular noun for a count of 1; defaults to the plural without a trailing "s". */
    singular?: string;
    /** The list is narrowed by a filter. */
    filtered?: boolean;
  }>(),
  { total: undefined, singular: undefined, filtered: false }
);

const noun = computed(() => (props.count === 1 && props.total === undefined ? (props.singular ?? props.label.replace(/s$/, "")) : props.label));
const partial = computed(() => props.total !== undefined && props.total !== props.count);
</script>

<template>
  <span class="inline-flex items-center rounded-full bg-surface-container-high px-2.5 py-0.5 text-[12px] font-medium tabular-nums text-on-surface-variant" role="status" aria-live="polite">
    <template v-if="partial && filtered">{{ count.toLocaleString() }} of {{ total!.toLocaleString() }} {{ label }} match</template>
    <template v-else-if="partial">Showing {{ count.toLocaleString() }} of {{ total!.toLocaleString() }} {{ label }}</template>
    <template v-else>{{ count.toLocaleString() }} {{ noun }}</template>
  </span>
</template>
