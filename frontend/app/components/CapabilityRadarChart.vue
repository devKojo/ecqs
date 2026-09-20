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

const LABELS = ["Maintainability", "Architectural Integrity", "Security", "Testing", "Documentation", "Performance"];

const chartData = computed(() => {
  const target = props.target ?? 80;
  return {
    labels: LABELS,
    datasets: [
      {
        label: "This Analysis",
        data: [
          props.maintainability,
          props.architecturalIntegrity,
          props.security,
          props.testing,
          props.documentation,
          props.performance,
        ],
        backgroundColor: "rgba(99, 102, 241, 0.25)",
        borderColor: "rgba(99, 102, 241, 1)",
        borderWidth: 2,
        pointBackgroundColor: "rgba(99, 102, 241, 1)",
      },
      {
        label: "Enterprise Target",
        data: LABELS.map(() => target),
        backgroundColor: "rgba(148, 163, 184, 0.08)",
        borderColor: "rgba(148, 163, 184, 0.6)",
        borderWidth: 1,
        borderDash: [6, 4],
        pointRadius: 0,
      },
    ],
  };
});

const chartOptions = {
  responsive: true,
  maintainAspectRatio: false,
  scales: {
    r: {
      min: 0,
      max: 100,
      ticks: { stepSize: 25, backdropColor: "transparent", color: "rgba(148, 163, 184, 0.8)" },
      grid: { color: "rgba(148, 163, 184, 0.2)" },
      angleLines: { color: "rgba(148, 163, 184, 0.2)" },
      pointLabels: { color: "rgba(226, 232, 240, 0.9)", font: { size: 11 } },
    },
  },
  plugins: {
    legend: { labels: { color: "rgba(226, 232, 240, 0.9)" } },
  },
};
</script>

<template>
  <div style="height: 280px">
    <Radar :data="chartData" :options="chartOptions" />
  </div>
</template>
