<script setup lang="ts">
import type { Row } from "~/utils/trace";

// The rulebook view (traceability UI spec 5, key b): every rule applied in this run, one line each, with how many cases
// it evaluated and how many fired. Enter opens the stored definition. The header's hash covers all the definitions.
defineProps<{ head: string; rows: Row[]; open: ReadonlySet<string>; cursor: number }>();
const emit = defineEmits<{ select: [index: number] }>();
</script>

<template>
  <div>
    <div class="tt-row t-note" style="padding-left: 12px"><span class="tt-dt dim">{{ head }}</span></div>
    <TraceLine v-for="(r, i) in rows" :key="r.node.id" :node="r.node" :depth="r.depth" :open="open.has(r.node.id!)" :current="i === cursor" :index="i" @select="emit('select', $event)" />
  </div>
</template>
