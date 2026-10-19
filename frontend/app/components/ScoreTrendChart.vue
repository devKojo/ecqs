<script setup lang="ts">
// Line + area chart of 0-100 scores over time. It measures its container and draws
// at that size (no scaling, so text and dots stay crisp and it always fills the
// card). Colours come from the theme via Tailwind's stroke-*/fill-* utilities and
// CSS variables, so it reads correctly in both light and dark mode.
const props = withDefaults(
  defineProps<{
    points: { label: string; value: number }[];
    ariaLabel?: string;
  }>(),
  { ariaLabel: "Score trend" }
);

const LEFT = 28; // room for the y-axis labels
const RIGHT = 10;
const TOP = 10;
const BOTTOM_PAD = 10;
const GRID_VALUES = [100, 75, 50, 25, 0];

const root = ref<HTMLElement | null>(null);
const width = ref(400);
const height = ref(130);

let observer: ResizeObserver | null = null;
onMounted(() => {
  if (!root.value) return;
  observer = new ResizeObserver(([entry]) => {
    if (!entry) return;
    width.value = Math.max(160, Math.round(entry.contentRect.width));
    height.value = Math.max(90, Math.round(entry.contentRect.height));
  });
  observer.observe(root.value);
});
onBeforeUnmount(() => observer?.disconnect());

const bottom = computed(() => height.value - BOTTOM_PAD);
const yFor = (value: number) => bottom.value - (Math.min(100, Math.max(0, value)) / 100) * (bottom.value - TOP);

const plotted = computed(() => {
  const n = props.points.length;
  const span = width.value - LEFT - RIGHT;
  return props.points.map((p, i) => ({ ...p, x: n > 1 ? LEFT + (i / (n - 1)) * span : LEFT + span / 2, y: yFor(p.value) }));
});

const linePath = computed(() => plotted.value.map((p, i) => `${i === 0 ? "M" : "L"}${p.x},${p.y}`).join(" "));
const areaPath = computed(() => {
  const pts = plotted.value;
  if (!pts.length) return "";
  return `${linePath.value} L${pts[pts.length - 1]!.x},${bottom.value} L${pts[0]!.x},${bottom.value} Z`;
});

const gradientId = `trend-${useId()}`;
</script>

<template>
  <div ref="root" class="h-full w-full">
    <svg class="block overflow-visible" :width="width" :height="height" :viewBox="`0 0 ${width} ${height}`" role="img" :aria-label="ariaLabel">
      <defs>
        <linearGradient :id="gradientId" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" style="stop-color: rgb(var(--color-primary)); stop-opacity: 0.28" />
          <stop offset="100%" style="stop-color: rgb(var(--color-primary)); stop-opacity: 0" />
        </linearGradient>
      </defs>
      <g v-for="g in GRID_VALUES" :key="g">
        <line class="stroke-outline-variant" stroke-dasharray="2 4" :x1="LEFT" :x2="width - RIGHT" :y1="yFor(g)" :y2="yFor(g)" />
        <text class="fill-on-surface-variant" font-size="10" text-anchor="end" :x="LEFT - 6" :y="yFor(g) + 3">{{ g }}</text>
      </g>
      <path :d="areaPath" :fill="`url(#${gradientId})`" />
      <path :d="linePath" class="stroke-primary" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" />
      <circle
        v-for="(p, i) in plotted"
        :key="`${p.label}-${i}`"
        :cx="p.x"
        :cy="p.y"
        :r="i === plotted.length - 1 ? 4.5 : 3"
        class="fill-primary stroke-surface-container"
        stroke-width="1.5"
      >
        <title>{{ p.label }}: {{ p.value.toFixed(1) }}</title>
      </circle>
    </svg>
  </div>
</template>
