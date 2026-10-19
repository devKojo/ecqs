<script setup lang="ts">
// Skeleton shown while a page's main data loads, so the layout doesn't jump when it arrives.
withDefaults(defineProps<{ label?: string; rows?: number }>(), { label: "Loading", rows: 3 });
</script>

<template>
  <div class="space-y-4 animate-pulse" role="status" :aria-label="label">
    <div class="h-8 w-64 rounded bg-surface-container-highest" />
    <div class="h-4 w-96 max-w-full rounded bg-surface-container-highest" />
    <div v-for="n in rows" :key="n" class="h-24 rounded-lg bg-surface-container" />
    <span class="sr-only">{{ label }}…</span>
  </div>
</template>
