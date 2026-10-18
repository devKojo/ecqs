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

// Overlays both sources' component scores so strengths and gaps are visible at a glance.
const props = defineProps<{
  a: Record<string, number>;
  b: Record<string, number>;
  labelA?: string;
  labelB?: string;
}>();

const { theme } = useTheme();

const AXES = [
  { label: ["Maintainability"], key: "maintainability" },
  { label: ["Architectural", "Integrity"], key: "architecturalIntegrity" },
  { label: ["Security"], key: "security" },
  { label: ["Testing"], key: "testing" },
  { label: ["Documentation"], key: "documentation" },
  { label: ["Performance"], key: "performance" },
] as const;

function paletteFor(mode: Theme) {
  return mode === "dark"
    ? { text: "#e2e8f0", muted: "#cbd5e1", grid: "rgba(203, 213, 225, 0.35)", a: "#818cf8", aFill: "rgba(129, 140, 248, 0.25)", b: "#fb923c", bFill: "rgba(251, 146, 60, 0.25)" }
    : { text: "#0f172a", muted: "#334155", grid: "rgba(51, 65, 85, 0.3)", a: "#4338ca", aFill: "rgba(67, 56, 202, 0.2)", b: "#c2410c", bFill: "rgba(194, 65, 12, 0.2)" };
}

function buildData(mode: Theme): ChartData<"radar"> {
  const p = paletteFor(mode);
  const series = (values: Record<string, number>, label: string, color: string, fill: string, dash?: number[]) => ({
    label,
    data: AXES.map((axis) => Math.round((values[axis.key] ?? 0) * 10) / 10),
    backgroundColor: fill,
    borderColor: color,
    borderWidth: 2.5,
    borderDash: dash,
    pointBackgroundColor: color,
    pointRadius: 3,
  });
  return {
    labels: AXES.map((axis) => [...axis.label]),
    datasets: [
      series(props.a, props.labelA ?? "Source A", p.a, p.aFill),
      series(props.b, props.labelB ?? "Source B", p.b, p.bFill, [6, 3]),
    ],
  };
}

function buildOptions(mode: Theme): ChartOptions<"radar"> {
  const p = paletteFor(mode);
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    layout: { padding: 8 },
    scales: {
      r: {
        min: 0,
        max: 100,
        ticks: { stepSize: 25, backdropColor: "transparent", color: p.muted, font: { size: 10 } },
        grid: { color: p.grid },
        angleLines: { color: p.grid },
        pointLabels: { color: p.text, font: { size: 11, weight: 600 } },
      },
    },
    plugins: { legend: { position: "bottom", labels: { color: p.text, font: { size: 12 }, padding: 12 } } },
  };
}

const chartData = computed(() => buildData(theme.value));
const chartOptions = computed(() => buildOptions(theme.value));

const container = ref<HTMLElement | null>(null);
const radar = ref<{ chart: ChartJS<"radar"> | null } | null>(null);

// Same print path as CapabilityRadarChart: redraw off-screen with the light palette for the PDF.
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
  <div ref="container" class="w-full" style="height: 300px" role="img" aria-label="Radar chart comparing component scores of Source A and Source B">
    <Radar ref="radar" :data="chartData" :options="chartOptions" />
  </div>
</template>
