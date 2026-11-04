<script setup lang="ts">
import type { Trace, TraceMode } from "~/types/trace";

// The Report | Trace switch (traceability UI spec 2): the Workspace's only new element. The Trace segment shows counts
// when a result exists, a spinner with elapsed seconds while a run is in progress, `✗ not saved` when the run has no
// durable record, and `·` for a result that has no trace.
const props = defineProps<{ modelValue: TraceMode; trace: Trace | null; hasResult: boolean; running: boolean }>();
const emit = defineEmits<{ "update:modelValue": [mode: TraceMode] }>();

const elapsed = ref(0);
let timer: ReturnType<typeof setInterval> | null = null;
let startedAt = 0;
watch(
  () => props.running,
  (running) => {
    if (timer) clearInterval(timer);
    timer = null;
    elapsed.value = 0;
    if (running) {
      startedAt = Date.now();
      timer = setInterval(() => (elapsed.value = Math.floor((Date.now() - startedAt) / 100) / 10), 100);
    }
  },
  { immediate: true }
);
onBeforeUnmount(() => timer && clearInterval(timer));

const label = computed(() => {
  if (props.running) return "running";
  if (!props.hasResult) return "none";
  if (!props.trace) return "legacy";
  return props.trace.saved ? "counts" : "unsaved";
});
const summary = computed(() => {
  if (label.value === "running") return `running ${elapsed.value.toFixed(1)}s`;
  if (label.value === "counts") return `${props.trace!.counts.p} passed, ${props.trace!.counts.f} failed`;
  if (label.value === "unsaved") return "not saved";
  if (label.value === "legacy") return "no trace";
  return "";
});

const segment = (on: boolean) => (on ? "bg-surface-container-lowest text-on-surface shadow-sm" : "text-on-surface-variant hover:text-on-surface");
</script>

<template>
  <div class="flex items-center bg-surface-container-high p-1 rounded-lg" role="tablist" aria-label="Result view">
    <button type="button" role="tab" :aria-selected="modelValue === 'report'" class="px-3 py-1 rounded text-body-sm font-semibold" :class="segment(modelValue === 'report')" @click="emit('update:modelValue', 'report')">Report</button>
    <button type="button" role="tab" :aria-selected="modelValue === 'trace'" :title="summary" class="px-3 py-1 rounded text-body-sm font-semibold flex items-center gap-2" :class="segment(modelValue === 'trace')" @click="emit('update:modelValue', 'trace')">
      <span>Trace</span>
      <span class="font-mono text-[12px]" :aria-label="summary">
        <template v-if="label === 'running'"><TraceSpinner /> {{ elapsed.toFixed(1) }}s</template>
        <template v-else-if="label === 'counts'"><span class="text-[#166534] dark:text-[#4ade80]">✓ {{ trace!.counts.p }}</span> <span class="text-[#991b1b] dark:text-[#f87171]">✗ {{ trace!.counts.f }}</span></template>
        <template v-else-if="label === 'unsaved'"><span class="text-[#991b1b] dark:text-[#f87171]">✗ not saved</span></template>
        <template v-else-if="label === 'legacy'">·</template>
      </span>
    </button>
  </div>
</template>
