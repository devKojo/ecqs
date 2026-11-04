<script setup lang="ts">
import { SPINNER_FRAMES } from "~/utils/trace";

// Braille spinner, 80 ms per frame (traceability UI spec 6). `offset` starts each running line on a different frame so a
// pool of checks does not pulse in unison. Under reduced motion it is a still "…" and says "running" to a screen reader.
const props = withDefaults(defineProps<{ offset?: number }>(), { offset: 0 });

const reduced = ref(false);
const tick = ref(0);
let timer: ReturnType<typeof setInterval> | null = null;

onMounted(() => {
  reduced.value = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!reduced.value) timer = setInterval(() => (tick.value += 1), 80);
});
onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
});

const frame = computed(() => (reduced.value ? "…" : SPINNER_FRAMES[(tick.value + props.offset) % SPINNER_FRAMES.length]));
</script>

<template>
  <span class="trace-spinner" aria-hidden="true">{{ frame }}</span>
  <span class="sr-only">running</span>
</template>
