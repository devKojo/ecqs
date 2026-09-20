<script setup lang="ts">
interface StaticFinding {
  line: number;
  column: number;
  ruleId: string | null;
  severity: "warning" | "error";
  message: string;
}
interface OwaspFinding {
  owaspCategory: string;
  cweId: string;
  line: number;
  snippet: string;
  remediationHint: string;
}
interface SecretFinding {
  line: number;
  kind: string;
  snippet: string;
}
interface EcqsBreakdownEntry {
  value: number;
  weight: number;
  contribution: number;
  interpretation: string;
}
interface EcqsMethodology {
  description: string;
  weights: Record<string, number>;
  benchmarks: { min: number; label: string }[];
  componentDescriptions: Record<string, string>;
  metricDescriptions: Record<string, string>;
}
export interface StaticResult {
  supported: boolean;
  findings: StaticFinding[];
  security: {
    owaspFindings: OwaspFinding[];
    secrets: SecretFinding[];
  };
  signals: {
    avgCyclomaticComplexity: number;
    maxCyclomaticComplexity: number;
    duplicationPercent: number;
    avgFunctionLength: number;
    docCoveragePercent: number;
    errorHandlingCoveragePercent: number;
    loggingCoveragePercent: number;
  };
  ecqs: {
    score: number;
    interpretation: string;
    methodology: EcqsMethodology;
    breakdown: Record<string, EcqsBreakdownEntry>;
  };
}
export type SectionKey = "breakdown" | "methodology" | "summary" | "security" | "eslint";

const props = defineProps<{
  result: StaticResult;
  sectionOpen: Record<SectionKey, boolean>;
}>();

const emit = defineEmits<{ "toggle-section": [SectionKey] }>();

const COMPONENT_ROWS: { key: string; label: string }[] = [
  { key: "maintainability", label: "Maintainability" },
  { key: "architecturalIntegrity", label: "Architectural Integrity" },
  { key: "security", label: "Security" },
  { key: "testing", label: "Testing" },
  { key: "documentation", label: "Documentation" },
  { key: "performance", label: "Performance" },
];
const COMPONENT_KEYS = new Set(COMPONENT_ROWS.map((c) => c.key));

// Mirrors the subset of frontend/app/pages/analyses/[id]/results.vue's
// SIGNAL_METADATA relevant to the metrics a single-snippet ECQS report can
// emit (see workspace.service.ts's buildEcqsReport) — same labels/units so a
// metric reads identically whether it came from a full submission or a
// pasted snippet.
const METRIC_METADATA: Record<string, { label: string; unit?: "%" | "count" }> = {
  eslintErrorDensity: { label: "ESLint Error Density", unit: "%" },
  eslintWarningDensity: { label: "ESLint Warning Density", unit: "%" },
  duplicationPercent: { label: "Code Duplication", unit: "%" },
  avgFunctionLength: { label: "Avg. Function Length", unit: "count" },
  avgCyclomaticComplexity: { label: "Avg. Cyclomatic Complexity", unit: "count" },
  docCoveragePercent: { label: "Documentation Coverage", unit: "%" },
  secretsFound: { label: "Hardcoded Secrets Found", unit: "count" },
  owaspFindingsCount: { label: "OWASP Pattern Findings", unit: "count" },
  godClassCandidates: { label: "God Class Candidates", unit: "count" },
  circularDependencyCount: { label: "Circular Dependencies", unit: "count" },
};

function humanizeMetricName(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());
}

function formatMetricValue(name: string, value: number): string {
  const meta = METRIC_METADATA[name];
  const formatted = value.toFixed(Number.isInteger(value) ? 0 : 1);
  return meta?.unit === "%" ? `${formatted}%` : formatted;
}

// Backend sends benchmarks ordered highest-to-lowest ({min:85,...},
// {min:70,...}, ...) with no explicit upper bound — derive one from the
// previous (higher) tier's min so the table reads as a real range instead of
// every row ending in "100".
const benchmarkRanges = computed(() => {
  const benchmarks = props.result.ecqs.methodology.benchmarks;
  return benchmarks.map((b, i) => ({
    label: b.label,
    range: i === 0 ? `${b.min}+` : `${b.min} – ${(benchmarks[i - 1]!.min - 0.1).toFixed(1)}`,
  }));
});

const componentRows = computed(() => {
  const breakdown = props.result.ecqs.breakdown;
  return COMPONENT_ROWS.map((c) => ({ ...c, entry: breakdown[c.key] }));
});

const metricRows = computed(() => {
  const breakdown = props.result.ecqs.breakdown;
  return Object.entries(breakdown)
    .filter(([name]) => !COMPONENT_KEYS.has(name))
    .map(([name, entry]) => ({
      name,
      label: METRIC_METADATA[name]?.label ?? humanizeMetricName(name),
      display: formatMetricValue(name, entry.value),
      interpretation: entry.interpretation,
    }));
});

const signalStats = computed(() => {
  const s = props.result.signals;
  return [
    { label: "Avg. cyclomatic complexity", value: s.avgCyclomaticComplexity.toFixed(1) },
    { label: "Max. cyclomatic complexity", value: s.maxCyclomaticComplexity.toFixed(1) },
    { label: "Duplication", value: `${s.duplicationPercent.toFixed(0)}%` },
    { label: "Avg. function length", value: `${s.avgFunctionLength.toFixed(1)} lines` },
    { label: "Doc coverage", value: `${s.docCoveragePercent.toFixed(0)}%` },
    { label: "Error-handling coverage", value: `${s.errorHandlingCoveragePercent.toFixed(0)}%` },
    { label: "Logging coverage", value: `${s.loggingCoveragePercent.toFixed(0)}%` },
  ];
});

// Colors the score/interpretation consistently with the same 4-tier
// benchmark the backend uses to derive the "interpretation" string
// (workspace.service.ts's ECQS_SCORE_BENCHMARKS) — one color scale, driven
// by the same thresholds, instead of a separate hardcoded numeric cutoff.
function interpretationColor(interpretation: string) {
  if (interpretation === "Excellent") return "text-primary";
  if (interpretation === "Good") return "text-primary";
  if (interpretation === "Fair") return "text-tertiary";
  return "text-error";
}
</script>

<template>
  <div class="border-b border-outline-variant">
    <button
      class="w-full px-4 py-1.5 bg-surface-container-low text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider flex items-center justify-between hover:bg-surface-container-high transition-colors"
      @click="emit('toggle-section', 'breakdown')"
    >
      <span>ECQS Breakdown Report</span>
      <span class="material-symbols-outlined text-[16px]">{{ sectionOpen.breakdown ? "expand_less" : "expand_more" }}</span>
    </button>
    <template v-if="sectionOpen.breakdown">
      <table class="w-full text-left border-collapse text-body-sm">
        <thead>
          <tr class="border-b border-outline-variant">
            <th class="px-4 py-1.5 text-label-caps font-label-caps text-on-surface-variant">Dimension</th>
            <th class="px-4 py-1.5 text-label-caps font-label-caps text-on-surface-variant text-center">Weight</th>
            <th class="px-4 py-1.5 text-label-caps font-label-caps text-on-surface-variant text-right">Score</th>
            <th class="px-4 py-1.5 text-label-caps font-label-caps text-on-surface-variant text-right">Interpretation</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-outline-variant">
          <tr v-for="c in componentRows" :key="c.key">
            <td class="px-4 py-1.5 font-medium text-on-surface">{{ c.label }}</td>
            <td class="px-4 py-1.5 text-center text-on-surface-variant">{{ Math.round((c.entry?.weight ?? 0) * 100) }}%</td>
            <td class="px-4 py-1.5 font-code-xs text-code-xs text-right">{{ (c.entry?.value ?? 0).toFixed(1) }}</td>
            <td class="px-4 py-1.5 text-right font-medium" :class="interpretationColor(c.entry?.interpretation ?? '')">{{ c.entry?.interpretation }}</td>
          </tr>
        </tbody>
      </table>
      <div class="px-4 py-1.5 text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider bg-surface-container-low">
        Per-Metric Interpretation
      </div>
      <ul class="divide-y divide-outline-variant">
        <li v-for="m in metricRows" :key="m.name" class="px-4 py-1.5 text-body-sm flex items-center justify-between gap-3">
          <span class="text-on-surface">{{ m.label }}</span>
          <span class="flex items-center gap-3">
            <span class="font-code-xs font-code-xs text-on-surface-variant">{{ m.display }}</span>
            <span class="font-medium w-28 text-right" :class="interpretationColor(m.interpretation)">{{ m.interpretation }}</span>
          </span>
        </li>
      </ul>
    </template>
  </div>

  <div class="border-b border-outline-variant">
    <button
      class="w-full px-4 py-1.5 bg-surface-container-low text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider flex items-center justify-between hover:bg-surface-container-high transition-colors"
      @click="emit('toggle-section', 'methodology')"
    >
      <span>Scoring Methodology</span>
      <span class="material-symbols-outlined text-[16px]">{{ sectionOpen.methodology ? "expand_less" : "expand_more" }}</span>
    </button>
    <div v-if="sectionOpen.methodology" class="p-4 space-y-4 text-body-sm">
      <p class="text-on-surface-variant">{{ result.ecqs.methodology.description }}</p>

      <div>
        <h4 class="text-label-caps font-label-caps text-on-surface-variant uppercase mb-1">Score Benchmarks</h4>
        <table class="w-full text-left border-collapse">
          <tbody class="divide-y divide-outline-variant">
            <tr v-for="b in benchmarkRanges" :key="b.label">
              <td class="py-1 pr-4 font-medium" :class="interpretationColor(b.label)">{{ b.label }}</td>
              <td class="py-1 text-on-surface-variant">{{ b.range }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div>
        <h4 class="text-label-caps font-label-caps text-on-surface-variant uppercase mb-1">Dimensions (weighted into the ECQS score)</h4>
        <ul class="space-y-1.5">
          <li v-for="c in componentRows" :key="c.key">
            <span class="font-medium text-on-surface">{{ c.label }}</span>
            <span class="text-on-surface-variant"> ({{ Math.round((c.entry?.weight ?? 0) * 100) }}%)</span>
            <span class="block text-on-surface-variant">{{ result.ecqs.methodology.componentDescriptions[c.key] }}</span>
          </li>
        </ul>
      </div>

      <div>
        <h4 class="text-label-caps font-label-caps text-on-surface-variant uppercase mb-1">Metrics Feeding Those Dimensions</h4>
        <ul class="space-y-1.5">
          <li v-for="m in metricRows" :key="m.name">
            <span class="font-medium text-on-surface">{{ m.label }}</span>
            <span class="block text-on-surface-variant">{{ result.ecqs.methodology.metricDescriptions[m.name] }}</span>
          </li>
        </ul>
      </div>
    </div>
  </div>

  <div class="border-b border-outline-variant">
    <button
      class="w-full px-4 py-1.5 bg-surface-container-low text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider flex items-center justify-between hover:bg-surface-container-high transition-colors"
      @click="emit('toggle-section', 'summary')"
    >
      <span>Summary</span>
      <span class="material-symbols-outlined text-[16px]">{{ sectionOpen.summary ? "expand_less" : "expand_more" }}</span>
    </button>
    <dl v-if="sectionOpen.summary" class="px-4 py-2 grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2 text-body-sm">
      <div v-for="stat in signalStats" :key="stat.label">
        <dt class="text-code-xs font-code-xs text-on-surface-variant">{{ stat.label }}</dt>
        <dd class="text-on-surface font-medium">{{ stat.value }}</dd>
      </div>
    </dl>
  </div>

  <div class="border-b border-outline-variant">
    <button
      class="w-full px-4 py-1.5 bg-surface-container-low text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider flex items-center justify-between hover:bg-surface-container-high transition-colors"
      @click="emit('toggle-section', 'security')"
    >
      <span>Security (OWASP + secrets)</span>
      <span class="material-symbols-outlined text-[16px]">{{ sectionOpen.security ? "expand_less" : "expand_more" }}</span>
    </button>
    <template v-if="sectionOpen.security">
      <div v-if="result.security.owaspFindings.length === 0 && result.security.secrets.length === 0" class="px-4 py-2 text-body-sm text-on-surface-variant">
        No OWASP patterns or secrets detected.
      </div>
      <ul v-else class="divide-y divide-outline-variant">
        <li v-for="(f, i) in result.security.owaspFindings" :key="`owasp-${i}`" class="px-4 py-2 text-body-sm flex gap-3">
          <span class="font-code-xs font-code-xs text-on-surface-variant w-12 shrink-0">L{{ f.line }}</span>
          <span class="font-bold text-error text-[10px] w-20 shrink-0">{{ f.cweId }}</span>
          <span class="text-on-surface">
            {{ f.owaspCategory }}
            <span class="block text-on-surface-variant">{{ f.remediationHint }}</span>
          </span>
        </li>
        <li v-for="(f, i) in result.security.secrets" :key="`secret-${i}`" class="px-4 py-2 text-body-sm flex gap-3">
          <span class="font-code-xs font-code-xs text-on-surface-variant w-12 shrink-0">L{{ f.line }}</span>
          <span class="font-bold text-error text-[10px] w-20 shrink-0">Secret</span>
          <span class="text-on-surface">{{ f.kind }}</span>
        </li>
      </ul>
    </template>
  </div>

  <div>
    <button
      class="w-full px-4 py-1.5 bg-surface-container-low text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider flex items-center justify-between hover:bg-surface-container-high transition-colors border-b border-outline-variant"
      @click="emit('toggle-section', 'eslint')"
    >
      <span>ESLint Findings</span>
      <span class="material-symbols-outlined text-[16px]">{{ sectionOpen.eslint ? "expand_less" : "expand_more" }}</span>
    </button>
    <template v-if="sectionOpen.eslint">
      <div v-if="!result.supported" class="p-4 text-body-sm text-on-surface-variant">
        ESLint findings are not available for this language (tree-sitter signals above still apply).
      </div>
      <div v-else-if="result.findings.length === 0" class="p-4 text-body-sm text-on-surface-variant">No ESLint issues found.</div>
      <ul v-else class="divide-y divide-outline-variant">
        <li v-for="(f, i) in result.findings" :key="i" class="px-4 py-2 text-body-sm flex gap-3">
          <span class="font-code-xs font-code-xs text-on-surface-variant w-16 shrink-0">{{ f.line }}:{{ f.column }}</span>
          <span :class="f.severity === 'error' ? 'text-error' : 'text-tertiary'" class="font-bold uppercase text-[10px] w-16 shrink-0">{{ f.severity }}</span>
          <span class="text-on-surface">{{ f.message }} <span class="text-on-surface-variant">({{ f.ruleId }})</span></span>
        </li>
      </ul>
    </template>
  </div>
</template>
