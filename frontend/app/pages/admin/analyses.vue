<script setup lang="ts">
definePageMeta({ middleware: "auth", layout: "app" });
useHead({ title: "All Analyses | ECQS Admin", htmlAttrs: { class: "dark" } });
</script>

<template>
  <div class="max-w-[700px] mx-auto space-y-6">
    <h1 class="font-display-lg text-display-lg text-on-surface mb-2">All Analyses</h1>
    <div class="bg-surface-container border border-outline-variant rounded-xl p-6 flex items-start gap-3">
      <span class="material-symbols-outlined text-tertiary text-[24px]">construction</span>
      <div>
        <p class="text-body-md font-medium text-on-surface mb-1">Not available yet</p>
        <p class="text-body-sm text-on-surface-variant">
          A cross-project analysis listing requires a backend aggregation endpoint that doesn't exist yet — analyses are
          currently only listable per-project. See
          <NuxtLink to="/projects" class="text-primary hover:underline">Projects</NuxtLink> to view analyses for a specific project.
        </p>
      </div>
    </div>
  </div>
</template>
