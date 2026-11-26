<script setup lang="ts">
// Visible feedback while the app is waiting on the network: a thin progress bar for any pending API request or
// page navigation, and - once it has been waiting a while - a note that it is still working, so a long request
// never looks like a frozen page. The wording stays neutral: a dynamic analysis legitimately runs for up to 30s.
const { pending } = useRequestActivity();

const SLOW_AFTER_MS = 1500;
const showBar = ref(false);
const slow = ref(false);
let barTimer: ReturnType<typeof setTimeout> | undefined;
let slowTimer: ReturnType<typeof setTimeout> | undefined;

watch(
  pending,
  (count) => {
    if (count > 0) {
      // Short delay so instant requests don't flash a bar.
      barTimer ??= setTimeout(() => (showBar.value = true), 150);
      slowTimer ??= setTimeout(() => (slow.value = true), SLOW_AFTER_MS);
    } else {
      clearTimeout(barTimer);
      clearTimeout(slowTimer);
      barTimer = slowTimer = undefined;
      showBar.value = false;
      slow.value = false;
    }
  },
  { immediate: true }
);
onBeforeUnmount(() => {
  clearTimeout(barTimer);
  clearTimeout(slowTimer);
});
</script>

<template>
  <div>
    <NuxtLoadingIndicator color="rgb(var(--color-primary))" :height="3" :throttle="150" />
    <div v-if="showBar" class="fixed inset-x-0 top-0 z-[100] h-[3px] overflow-hidden bg-primary/20" aria-hidden="true">
      <div class="h-full w-1/3 bg-primary animate-[ecqs-slide_1.1s_ease-in-out_infinite]" />
    </div>
    <div
      v-if="slow"
      class="fixed bottom-4 left-1/2 z-[100] flex -translate-x-1/2 items-center gap-2 rounded-lg border border-outline-variant bg-surface-container-high px-4 py-2 text-body-sm text-on-surface shadow-lg"
      role="status"
      aria-live="polite"
    >
      <span class="material-symbols-outlined animate-spin text-[18px] text-primary">progress_activity</span>
      Still working… this can take a moment.
    </div>
  </div>
</template>

<style>
@keyframes ecqs-slide {
  0% {
    transform: translateX(-100%);
  }
  100% {
    transform: translateX(300%);
  }
}
</style>
