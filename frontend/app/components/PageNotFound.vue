<script setup lang="ts">
// Friendly "that doesn't exist" state with a way out, instead of a bare red line.
withDefaults(
  defineProps<{
    title?: string;
    message?: string;
    backTo?: string;
    backLabel?: string;
  }>(),
  {
    title: "We couldn't find that",
    message: "It may have been deleted, or it may belong to a different account.",
    backTo: "/dashboard",
    backLabel: "Back to dashboard",
  }
);
</script>

<template>
  <div class="mx-auto max-w-md rounded-xl border border-outline-variant bg-surface-container p-8 text-center space-y-3" role="alert">
    <span class="material-symbols-outlined text-[40px] text-on-surface-variant">search_off</span>
    <h2 class="font-headline-md text-headline-md text-on-surface">{{ title }}</h2>
    <p class="text-body-sm text-on-surface-variant">{{ message }}</p>
    <NuxtLink :to="backTo" class="inline-flex items-center gap-1 text-primary hover:underline text-body-sm font-medium">
      <span class="material-symbols-outlined text-[16px]">arrow_back</span>{{ backLabel }}
    </NuxtLink>
  </div>
</template>
