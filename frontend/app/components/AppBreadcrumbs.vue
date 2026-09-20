<script setup lang="ts">
export interface BreadcrumbItem {
  label: string;
  to?: string;
}

defineProps<{ items: BreadcrumbItem[] }>();
</script>

<template>
  <nav class="flex items-center gap-1 flex-wrap mb-3" aria-label="Breadcrumb">
    <template v-for="(item, i) in items" :key="i">
      <NuxtLink v-if="item.to" :to="item.to" class="text-body-sm text-on-surface-variant hover:text-primary transition-colors">
        {{ item.label }}
      </NuxtLink>
      <span v-else class="text-body-sm text-on-surface font-medium">{{ item.label }}</span>
      <span v-if="i < items.length - 1" class="material-symbols-outlined text-[16px] text-on-surface-variant/50 mx-0.5">chevron_right</span>
    </template>
  </nav>
</template>
