<script setup lang="ts">
import {
  Chart as ChartJS,
  RadialLinearScale,
  PointElement,
  LineElement,
  Filler,
  Tooltip,
  Legend,
  type ChartData,
  type ChartOptions,
} from "chart.js";
import { Radar } from "vue-chartjs";
import type { Theme } from "~/composables/useTheme";
import { registerChartPrint, unregisterChartPrint } from "~/utils/chart-print";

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

// Colours per theme: pale-on-dark text vanishes on a light surface, so text and
// gridlines are picked per theme with enough contrast to read at small sizes. The
// PDF export draws the chart again with the "light" palette (see chart-print.ts).
function paletteFor(mode: Theme) {
  return mode === "dark"
    ? { text: "#e2e8f0", muted: "#cbd5e1", grid: "rgba(203, 213, 225, 0.35)", target: "rgba(203, 213, 225, 0.8)", series: "#818cf8", seriesFill: "rgba(129, 140, 248, 0.3)" }
    : { text: "#0f172a", muted: "#334155", grid: "rgba(51, 65, 85, 0.3)", target: "rgba(51, 65, 85, 0.75)", series: "#4338ca", seriesFill: "rgba(67, 56, 202, 0.22)" };
}

function buildData(mode: Theme): ChartData<"radar"> {
  const palette = paletteFor(mode);
  const target = props.target ?? 80;
  return {
    labels: AXES.map((axis) => [...axis.label]),
    datasets: [
      {
        label: "This Analysis",
        data: values.value,
        backgroundColor: palette.seriesFill,
        borderColor: palette.series,
        borderWidth: 3,
        pointBackgroundColor: palette.series,
        pointRadius: 4,
      },
      {
        label: "Enterprise Target",
        data: AXES.map(() => target),
        backgroundColor: "transparent",
        borderColor: palette.target,
        borderWidth: 2,
        borderDash: [6, 4],
        pointRadius: 0,
      },
    ],
  };
}

function buildOptions(mode: Theme): ChartOptions<"radar"> {
  const palette = paletteFor(mode);
  return {
    responsive: true,
    maintainAspectRatio: false,
    // No animation: a half-drawn frame must never be what gets captured.
    animation: false,
    layout: { padding: 12 },
    scales: {
      r: {
        min: 0,
        max: 100,
        ticks: { stepSize: 20, backdropColor: "transparent", color: palette.muted, font: { size: 11 } },
        grid: { color: palette.grid },
        angleLines: { color: palette.grid },
        pointLabels: {
          color: palette.text,
          font: { size: 13, weight: 600 },
          // Appends the score under the axis name, e.g. ["Security", "82"].
          callback: (_label: string, index: number) => [...AXES[index]!.label, String(Math.round(values.value[index] ?? 0))],
        },
      },
    },
    plugins: {
      legend: { position: "bottom", labels: { color: palette.text, font: { size: 12 }, padding: 16 } },
    },
  };
}

const chartData = computed(() => buildData(theme.value));
const chartOptions = computed(() => buildOptions(theme.value));

// ---- PDF export -----------------------------------------------------------------
const container = ref<HTMLElement | null>(null);
const radar = ref<{ chart: ChartJS<"radar"> | null } | null>(null);

// Draws this chart off-screen with the light palette at 2x resolution and returns it
// as a PNG data URL; the live chart on the page is not touched.
function renderForPrint(): string | null {
  const live = radar.value?.chart;
  if (!live) return null;
  const canvas = document.createElement("canvas");
  canvas.width = live.canvas.clientWidth;
  canvas.height = live.canvas.clientHeight;
  const print = new ChartJS(canvas, {
    type: "radar",
    data: buildData("light"),
    options: { ...buildOptions("light"), responsive: false, devicePixelRatio: 2 },
  });
  const image = print.toBase64Image("image/png", 1);
  print.destroy();
  return image;
}

onMounted(() => container.value && registerChartPrint(container.value, renderForPrint));
onBeforeUnmount(() => container.value && unregisterChartPrint(container.value));
</script>

<template>
  <div ref="container" class="w-full" style="height: 380px">
    <Radar ref="radar" :data="chartData" :options="chartOptions" />
  </div>
</template>
