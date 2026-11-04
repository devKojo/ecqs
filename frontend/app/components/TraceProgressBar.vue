<script setup lang="ts">
// 8 px bar (traceability UI spec 6): filled to `value` (0-100) when the server reports progress, otherwise a short block
// sliding across the track once per 1.2 s. Reduced motion: no slide, the bar fills without animation.
defineProps<{ value?: number | null; label: string }>();
</script>

<template>
  <span class="tt-pb" :class="value == null ? 'tt-pb-ind' : ''" role="progressbar" :aria-label="label" :aria-valuenow="value ?? undefined" aria-valuemin="0" aria-valuemax="100">
    <i :style="value == null ? undefined : { width: `${value}%` }" />
  </span>
</template>

<style>
.tt-pb { display: inline-block; vertical-align: middle; width: 120px; height: 8px; border-radius: 4px; background: #374151; overflow: hidden; margin-right: 8px; }
.tt-pb i { display: block; height: 100%; width: 0; background: #67e8f9; }
.tt-pb-ind i { width: 30%; animation: tt-slide 1.2s linear infinite; }
@keyframes tt-slide { from { margin-left: -30%; } to { margin-left: 100%; } }
@media (prefers-reduced-motion: reduce) { .tt-pb-ind i { animation: none; margin-left: 0; width: 100%; } }
</style>
