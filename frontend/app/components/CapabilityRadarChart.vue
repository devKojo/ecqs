<script setup lang="ts">
import { Chart as ChartJS, RadialLinearScale, PointElement, LineElement, Filler, Tooltip, Legend } from "chart.js";
import { Radar } from "vue-chartjs";

ChartJS.register(RadialLinearScale, PointElement, LineElement, Filler, Tooltip, Legend);

const props = defineProps<{
  maintainability: number;
  architecturalIntegrity: number;
  security: number;
  testing: number;
  documentation: number;
  performance: number;
  target?: number;
}>();

const { theme } = useTheme();

// Each axis is drawn as "Name / value" over up to three lines so long names
// ("Architectural Integrity") wrap instead of colliding with their neighbours
// and every score can be read straight off the chart.
const AXES = [
  { label: ["Maintainability"], key: "maintainability" },
  { label: ["Architectural", "Integrity"], key: "architecturalIntegrity" },
  { label: ["Security"], key: "security" },
  { label: ["Testing"], key: "testing" },
  { label: ["Documentation"], key: "documentation" },
  { label: ["Performance"], key: "performance" },
] as const;

const values = computed(() => AXES.map((axis) => props[axis.key]));

// Colors follow the active theme: pale-on-dark text vanishes on a light
// surface (and in the light-themed PDF export), so text and gridlines are
// picked per theme with enough contrast to read at small sizes.
const palette = computed(() =>
  theme.value === "dark"
    ? { text: "#e2e8f0", muted: "#cbd5e1", grid: "rgba(203, 213, 225, 0.35)", target: "rgba(203, 213, 225, 0.8)", series: "#818cf8", seriesFill: "rgba(129, 140, 248, 0.3)" }
    : { text: "#0f172a", muted: "#334155", grid: "rgba(51, 65, 85, 0.3)", target: "rgba(51, 65, 85, 0.75)", series: "#4338ca", seriesFill: "rgba(67, 56, 202, 0.22)" }
);

const chartData = computed(() => {
  const target = props.target ?? 80;
  return {
    labels: AXES.map((axis) => [...axis.label]),
    datasets: [
      {
        label: "This Analysis",
        data: values.value,
        backgroundColor: palette.value.seriesFill,
        borderColor: palette.value.series,
        borderWidth: 3,
        pointBackgroundColor: palette.value.series,
        pointRadius: 4,
      },
      {
        label: "Enterprise Target",
        data: AXES.map(() => target),
        backgroundColor: "transparent",
        borderColor: palette.value.target,
        borderWidth: 2,
        borderDash: [6, 4],
        pointRadius: 0,
      },
    ],
  };
});

const chartOptions = computed(() => ({
  responsive: true,
  maintainAspectRatio: false,
  // No animation: the PDF export re-themes the page and captures the canvas
  // right after, so a half-drawn frame must never be what gets captured.
  animation: false as const,
  layout: { padding: 12 },
  scales: {
    r: {
      min: 0,
      max: 100,
      ticks: { stepSize: 20, backdropColor: "transparent", color: palette.value.muted, font: { size: 11 } },
      grid: { color: palette.value.grid },
      angleLines: { color: palette.value.grid },
      pointLabels: {
        color: palette.value.text,
        font: { size: 13, weight: 600 },
        // Appends the score under the axis name, e.g. ["Security", "82"].
        callback: (_label: string, index: number) => [...AXES[index]!.label, String(Math.round(values.value[index] ?? 0))],
      },
    },
  },
  plugins: {
    legend: { position: "bottom" as const, labels: { color: palette.value.text, font: { size: 12 }, padding: 16 } },
  },
}));
</script>

<template>
  <div class="w-full" style="height: 380px">
    <Radar :data="chartData" :options="chartOptions" />
  </div>
</template>
