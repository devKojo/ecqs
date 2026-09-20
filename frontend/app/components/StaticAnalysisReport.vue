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
interface DependencyVulnerability {
  id: string;
  summary: string;
  severity: string;
}
interface DependencyVulnerabilityResult {
  package: string;
  version: string;
  ecosystem: string;
  vulnerabilities: DependencyVulnerability[];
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
    dependencyVulnerabilities: DependencyVulnerabilityResult[];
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

const COMPONENT_ROWS: { key: string; code: string; label: string; description: string }[] = [
  { key: "maintainability", code: "MS", label: "Maintainability", description: "Lint hygiene, duplication, and function size" },
  { key: "architecturalIntegrity", code: "AIS", label: "Architectural Integrity", description: "Circular dependencies and god classes" },
  { key: "security", code: "SS", label: "Security", description: "OWASP patterns and hardcoded secrets" },
  { key: "testing", code: "TS", label: "Testing & Fault Tolerance", description: "Error handling and test coverage" },
  { key: "documentation", code: "DS", label: "Documentation", description: "Doc comments over functions and classes" },
  { key: "performance", code: "PS", label: "Performance & Efficiency", description: "Cyclomatic complexity of functions" },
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
  dependencyVulnCriticalCount: { label: "Critical Dependency CVEs", unit: "count" },
  dependencyVulnHighCount: { label: "High Dependency CVEs", unit: "count" },
  dependencyVulnMediumCount: { label: "Medium Dependency CVEs", unit: "count" },
};

// Flattens each vulnerable dependency's advisories into one row per
// (package, advisory) pair, so the security table can list them alongside
// OWASP/secret findings instead of a separate nested block.
const dependencyVulnRows = computed(() =>
  props.result.security.dependencyVulnerabilities.flatMap((dep) =>
    dep.vulnerabilities.map((v) => ({ package: dep.package, version: dep.version, ecosystem: dep.ecosystem, ...v }))
  )
);

function severityBadgeClass(severity: string) {
  const s = severity.toUpperCase();
  if (s.includes("CRIT") || s.includes("HIGH")) return "bg-error text-on-error";
  if (s.includes("MED") || s.includes("MOD")) return "bg-tertiary text-on-tertiary";
  return "bg-surface-container text-secondary";
}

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
// previous (higher) tier's min so the table/legend reads as a real range
// instead of every row ending in "100".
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

const radarScores = computed(() => {
  const breakdown = props.result.ecqs.breakdown;
  return {
    maintainability: breakdown.maintainability?.value ?? 0,
    architecturalIntegrity: breakdown.architecturalIntegrity?.value ?? 0,
    security: breakdown.security?.value ?? 0,
    testing: breakdown.testing?.value ?? 0,
    documentation: breakdown.documentation?.value ?? 0,
    performance: breakdown.performance?.value ?? 0,
  };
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

// The score-interpretation benchmark thresholds mirror the backend's
// ECQS_SCORE_BENCHMARKS (workspace.service.ts) — used here for the two
// telemetry metrics (error-handling/logging coverage) that never go through
// signal-category-map.ts and so have no breakdown entry of their own.
function interpretValue(value: number): string {
  if (value >= 85) return "Excellent";
  if (value >= 70) return "Good";
  if (value >= 50) return "Fair";
  return "Needs Attention";
}

const telemetryTiles = computed(() => {
  const s = props.result.signals;
  const breakdown = props.result.ecqs.breakdown;
  return [
    { label: "Avg Complexity", value: s.avgCyclomaticComplexity.toFixed(1), caption: "Decision points + 1", interpretation: breakdown.avgCyclomaticComplexity?.interpretation },
    { label: "Max Complexity", value: s.maxCyclomaticComplexity.toFixed(1), caption: "Peak branching factor", interpretation: undefined },
    { label: "Duplication", value: `${s.duplicationPercent.toFixed(0)}%`, caption: "Token-shingle recurrence", interpretation: breakdown.duplicationPercent?.interpretation },
    { label: "Avg Func Length", value: `${s.avgFunctionLength.toFixed(1)}L`, caption: "Lines per function", interpretation: breakdown.avgFunctionLength?.interpretation },
    { label: "Doc Coverage", value: `${s.docCoveragePercent.toFixed(0)}%`, caption: "JSDoc / docstrings", interpretation: breakdown.docCoveragePercent?.interpretation },
    { label: "Error-Handling", value: `${s.errorHandlingCoveragePercent.toFixed(0)}%`, caption: "Try-catch guard", interpretation: interpretValue(s.errorHandlingCoveragePercent) },
    { label: "Logging Coverage", value: `${s.loggingCoveragePercent.toFixed(0)}%`, caption: "Audit trail", interpretation: interpretValue(s.loggingCoveragePercent) },
  ];
});

const formulaString = computed(() => {
  const w = props.result.ecqs.methodology.weights;
  return COMPONENT_ROWS.map((c) => `(${c.code} × ${Math.round((w[c.key] ?? 0) * 100)}%)`).join(" + ");
});

const totalFormulaString = computed(() =>
  componentRows.value.map((c) => (c.entry?.contribution ?? 0).toFixed(1)).join(" + ")
);

// Colors the score/interpretation consistently with the same 4-tier
// benchmark the backend uses to derive the "interpretation" string
// (workspace.service.ts's ECQS_SCORE_BENCHMARKS) — one color scale, driven
// by the same thresholds, instead of a separate hardcoded numeric cutoff.
function interpretationColor(interpretation: string | undefined) {
  if (interpretation === "Excellent" || interpretation === "Good") return "text-primary";
  if (interpretation === "Fair") return "text-tertiary";
  if (interpretation === "Needs Attention") return "text-error";
  return "text-secondary";
}

function badgeClass(interpretation: string | undefined) {
  if (interpretation === "Excellent") return "bg-secondary-container text-on-secondary-container";
  if (interpretation === "Good") return "bg-primary-fixed text-on-primary-fixed-variant";
  if (interpretation === "Fair") return "bg-tertiary-fixed text-on-tertiary-fixed";
  if (interpretation === "Needs Attention") return "bg-error-container text-on-error-container";
  return "bg-surface-container text-secondary";
}

function barClass(interpretation: string | undefined) {
  if (interpretation === "Excellent") return "bg-primary-container";
  if (interpretation === "Good") return "bg-primary";
  if (interpretation === "Fair") return "bg-tertiary";
  if (interpretation === "Needs Attention") return "bg-error";
  return "bg-secondary";
}

function dotClass(interpretation: string | undefined) {
  if (interpretation === "Excellent" || interpretation === "Good") return "bg-primary-container";
  if (interpretation === "Fair") return "bg-tertiary";
  if (interpretation === "Needs Attention") return "bg-error";
  return "bg-outline-variant";
}

// SVG radial gauge: circumference of r=50 circle = 2*pi*50.
const GAUGE_CIRCUMFERENCE = 314.159;
const gaugeOffset = computed(() => GAUGE_CIRCUMFERENCE * (1 - Math.min(Math.max(props.result.ecqs.score, 0), 100) / 100));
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
      <div class="p-4 grid grid-cols-1 lg:grid-cols-12 gap-4">
        <!-- Radial gauge + tier legend -->
        <div class="lg:col-span-5 bg-surface-container-low rounded-xl p-4 flex flex-col gap-4">
          <div class="flex items-center gap-6 justify-center">
            <div class="relative w-28 h-28 shrink-0 flex items-center justify-center">
              <svg class="w-full h-full -rotate-90" viewBox="0 0 120 120">
                <circle class="text-surface-container" cx="60" cy="60" fill="none" r="50" stroke="currentColor" stroke-width="10" />
                <circle
                  :class="interpretationColor(result.ecqs.interpretation)"
                  cx="60"
                  cy="60"
                  fill="none"
                  r="50"
                  stroke="currentColor"
                  :stroke-dasharray="GAUGE_CIRCUMFERENCE"
                  :stroke-dashoffset="gaugeOffset"
                  stroke-linecap="round"
                  stroke-width="10"
                  class="transition-all"
                />
              </svg>
              <div class="absolute flex flex-col items-center">
                <span class="font-display text-display font-extrabold text-on-surface leading-none">{{ result.ecqs.score.toFixed(1) }}</span>
                <span class="font-code-sm text-code-sm text-secondary">/ 100</span>
              </div>
            </div>
            <div class="flex flex-col gap-1 max-w-[150px]">
              <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full font-code-sm text-code-sm font-bold uppercase self-start" :class="badgeClass(result.ecqs.interpretation)">
                {{ result.ecqs.interpretation }}
              </span>
              <p class="font-body-sm text-[11px] text-secondary leading-snug">{{ result.ecqs.methodology.description }}</p>
            </div>
          </div>
          <div class="bg-surface-container-lowest rounded-lg p-3 grid grid-cols-2 gap-2 text-[11px]">
            <div v-for="b in benchmarkRanges" :key="b.label" class="flex items-center gap-1.5">
              <span class="w-2 h-2 rounded-full shrink-0" :class="dotClass(b.label)" />
              <span class="text-secondary">{{ b.label }}: <strong class="text-on-surface font-code-sm">{{ b.range }}</strong></span>
            </div>
          </div>
        </div>

        <!-- Radar chart -->
        <div class="lg:col-span-7 bg-surface-container-low rounded-xl p-4 flex flex-col">
          <span class="font-label-caps text-label-caps uppercase text-secondary mb-1">Capability Radar</span>
          <ClientOnly>
            <CapabilityRadarChart
              :maintainability="radarScores.maintainability"
              :architectural-integrity="radarScores.architecturalIntegrity"
              :security="radarScores.security"
              :testing="radarScores.testing"
              :documentation="radarScores.documentation"
              :performance="radarScores.performance"
            />
          </ClientOnly>
        </div>
      </div>

      <table class="w-full text-left border-collapse text-body-sm">
        <thead>
          <tr class="bg-surface-container-low text-secondary font-label-caps text-label-caps uppercase tracking-wider">
            <th class="px-4 py-1.5">Dimension</th>
            <th class="px-4 py-1.5 text-center">Weight</th>
            <th class="px-4 py-1.5">Normalized Score</th>
            <th class="px-4 py-1.5 text-center">Benchmark</th>
            <th class="px-4 py-1.5 text-right">Weighted Pts</th>
          </tr>
        </thead>
        <tbody class="divide-y divide-outline-variant">
          <tr v-for="c in componentRows" :key="c.key" class="hover:bg-surface-container-low/60 transition-colors">
            <td class="px-4 py-2">
              <div class="font-semibold text-on-surface">{{ c.label }}</div>
              <div class="text-[11px] text-secondary">{{ c.description }}</div>
            </td>
            <td class="px-4 py-2 text-center font-code-sm text-code-sm text-secondary">{{ Math.round((c.entry?.weight ?? 0) * 100) }}%</td>
            <td class="px-4 py-2 min-w-[140px]">
              <div class="flex items-center gap-2">
                <div class="w-full bg-surface-container h-2 rounded-full overflow-hidden">
                  <div class="h-full rounded-full" :class="barClass(c.entry?.interpretation)" :style="{ width: `${Math.min(c.entry?.value ?? 0, 100)}%` }" />
                </div>
                <span class="font-code-xs text-code-xs font-semibold text-on-surface w-9 text-right shrink-0">{{ (c.entry?.value ?? 0).toFixed(1) }}</span>
              </div>
            </td>
            <td class="px-4 py-2 text-center">
              <span class="px-2 py-0.5 rounded text-[10px] font-code-sm font-semibold" :class="badgeClass(c.entry?.interpretation)">{{ c.entry?.interpretation }}</span>
            </td>
            <td class="px-4 py-2 text-right font-code-sm text-code-sm font-bold text-on-surface">{{ (c.entry?.contribution ?? 0).toFixed(2) }}</td>
          </tr>
        </tbody>
      </table>
      <div class="mx-4 mb-4 mt-2 bg-surface-container-low rounded-lg p-3 flex flex-wrap items-center justify-between gap-2">
        <div class="font-code-sm text-code-sm text-secondary">Total Net ECQS: <span class="font-bold text-on-surface">{{ totalFormulaString }}</span></div>
        <div class="font-code-md text-code-md font-bold text-on-surface">= <span :class="interpretationColor(result.ecqs.interpretation)">{{ result.ecqs.score.toFixed(2) }} / 100</span></div>
      </div>

      <div class="px-4 py-1.5 text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider bg-surface-container-low">Per-Metric Interpretation</div>
      <div class="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        <div v-for="m in metricRows" :key="m.name" class="bg-surface-container-low p-3 rounded-lg flex flex-col justify-between gap-2">
          <div class="flex items-start justify-between gap-2">
            <span class="font-body-sm text-body-sm font-semibold text-on-surface">{{ m.label }}</span>
            <span class="px-1.5 py-0.5 rounded text-[9px] font-code-sm font-bold uppercase shrink-0" :class="badgeClass(m.interpretation)">{{ m.interpretation }}</span>
          </div>
          <div class="font-code-md text-code-md font-bold" :class="interpretationColor(m.interpretation)">{{ m.display }}</div>
        </div>
      </div>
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
      <div class="p-4 rounded-xl bg-surface-container-low flex flex-col gap-2">
        <span class="font-label-caps text-label-caps uppercase text-primary font-bold">Standard Formula</span>
        <div class="font-code-sm text-code-sm p-3 bg-surface-container-lowest rounded-lg text-on-surface font-semibold overflow-x-auto">ECQS = {{ formulaString }}</div>
        <p class="text-secondary">{{ result.ecqs.methodology.description }}</p>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        <div v-for="c in componentRows" :key="c.key" class="p-3 rounded-lg bg-surface-container-low flex flex-col gap-1">
          <span class="font-label-caps text-label-caps uppercase font-bold text-on-surface">{{ c.code }} — {{ c.label }} ({{ Math.round((c.entry?.weight ?? 0) * 100) }}%)</span>
          <p class="text-secondary text-[12px]">{{ result.ecqs.methodology.componentDescriptions[c.key] }}</p>
        </div>
      </div>

      <div>
        <h4 class="text-label-caps font-label-caps text-on-surface-variant uppercase mb-2">Metrics Feeding Those Dimensions</h4>
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          <div v-for="m in metricRows" :key="m.name" class="p-3 rounded-lg bg-surface-container-low flex flex-col gap-1">
            <span class="font-medium text-on-surface text-[12px]">{{ m.label }}</span>
            <p class="text-secondary text-[11px]">{{ result.ecqs.methodology.metricDescriptions[m.name] }}</p>
          </div>
        </div>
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
    <div v-if="sectionOpen.summary" class="p-4 grid grid-cols-2 sm:grid-cols-4 gap-3">
      <div v-for="t in telemetryTiles" :key="t.label" class="p-3 rounded-lg bg-surface-container-low flex flex-col justify-between gap-1.5">
        <div class="flex items-center justify-between">
          <span class="font-label-caps text-[10px] text-secondary uppercase font-semibold">{{ t.label }}</span>
          <span class="w-2 h-2 rounded-full shrink-0" :class="dotClass(t.interpretation)" />
        </div>
        <div class="font-headline-md text-headline-md font-bold font-code-md" :class="interpretationColor(t.interpretation)">{{ t.value }}</div>
        <div class="flex items-center justify-between gap-2">
          <span class="font-body-sm text-[11px] text-secondary">{{ t.caption }}</span>
          <span v-if="t.interpretation" class="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase shrink-0" :class="badgeClass(t.interpretation)">{{ t.interpretation }}</span>
        </div>
      </div>
    </div>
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
      <div
        v-if="result.security.owaspFindings.length === 0 && result.security.secrets.length === 0 && dependencyVulnRows.length === 0"
        class="flex flex-col items-center justify-center py-8 px-4 text-center"
      >
        <div class="w-12 h-12 rounded-full bg-secondary-container flex items-center justify-center mb-2">
          <span class="material-symbols-outlined text-[24px] text-primary">check_circle</span>
        </div>
        <h4 class="font-headline-md text-[15px] font-bold text-on-surface">No OWASP Patterns, Secrets, or Dependency CVEs Detected</h4>
        <p class="font-body-sm text-body-sm text-secondary mt-1">This snippet contains no matched injection sinks, high-entropy credential strings, or known-vulnerable dependencies.</p>
      </div>
      <div v-else class="p-4 flex flex-col gap-3">
        <div class="bg-error-container/30 p-3 rounded-xl flex items-center gap-3">
          <div class="w-9 h-9 rounded-lg bg-error text-on-error flex items-center justify-center shrink-0">
            <span class="material-symbols-outlined text-[20px]">key_off</span>
          </div>
          <p class="font-body-sm text-body-sm text-on-surface">
            <strong>{{ result.security.owaspFindings.length + result.security.secrets.length + dependencyVulnRows.length }} security finding(s)</strong> identified — review and remediate before merging.
          </p>
        </div>
        <div class="overflow-x-auto rounded-xl bg-surface-container-low">
          <table class="w-full text-left font-body-sm text-body-sm">
            <thead>
              <tr class="bg-surface-container text-secondary font-label-caps text-label-caps uppercase tracking-wider">
                <th class="p-3 pl-4">Location</th>
                <th class="p-3">Category</th>
                <th class="p-3">Finding</th>
                <th class="p-3">Severity</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-outline-variant text-on-surface">
              <tr v-for="(f, i) in result.security.owaspFindings" :key="`owasp-${i}`" class="hover:bg-surface-container-highest/50 transition-colors">
                <td class="p-3 pl-4 font-code-md text-code-md font-semibold text-primary">L{{ f.line }}</td>
                <td class="p-3"><span class="px-2 py-0.5 rounded bg-surface-container font-code-sm text-[11px]">{{ f.cweId }}</span></td>
                <td class="p-3 font-code-sm text-code-sm">
                  {{ f.owaspCategory }}
                  <span class="block text-secondary text-[11px] font-body-sm">{{ f.remediationHint }}</span>
                </td>
                <td class="p-3"><span class="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-error text-on-error">Critical</span></td>
              </tr>
              <tr v-for="(f, i) in result.security.secrets" :key="`secret-${i}`" class="hover:bg-surface-container-highest/50 transition-colors">
                <td class="p-3 pl-4 font-code-md text-code-md font-semibold text-primary">L{{ f.line }}</td>
                <td class="p-3"><span class="px-2 py-0.5 rounded bg-surface-container font-code-sm text-[11px]">Secret</span></td>
                <td class="p-3 font-code-sm text-code-sm">{{ f.kind }}</td>
                <td class="p-3"><span class="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-error text-on-error">Critical</span></td>
              </tr>
              <tr v-for="(v, i) in dependencyVulnRows" :key="`dep-vuln-${i}`" class="hover:bg-surface-container-highest/50 transition-colors">
                <td class="p-3 pl-4 font-code-md text-code-md font-semibold text-primary">{{ v.package }}@{{ v.version }}</td>
                <td class="p-3"><span class="px-2 py-0.5 rounded bg-surface-container font-code-sm text-[11px]">{{ v.ecosystem }}</span></td>
                <td class="p-3 font-code-sm text-code-sm">
                  {{ v.id }}
                  <span class="block text-secondary text-[11px] font-body-sm">{{ v.summary }}</span>
                </td>
                <td class="p-3"><span class="px-2 py-0.5 rounded text-[10px] font-bold uppercase" :class="severityBadgeClass(v.severity)">{{ v.severity }}</span></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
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
      <div v-else-if="result.findings.length === 0" class="flex flex-col items-center justify-center py-8 px-4 text-center">
        <div class="w-12 h-12 rounded-full bg-secondary-container flex items-center justify-center mb-2">
          <span class="material-symbols-outlined text-[24px] text-primary">check_circle</span>
        </div>
        <h4 class="font-headline-md text-[15px] font-bold text-on-surface">No ESLint Issues Found</h4>
        <p class="font-body-sm text-body-sm text-secondary mt-1">This snippet adheres cleanly to the core ESLint ruleset checked.</p>
      </div>
      <div v-else class="overflow-x-auto">
        <table class="w-full text-left font-body-sm text-body-sm">
          <thead>
            <tr class="bg-surface-container-low text-secondary font-label-caps text-label-caps uppercase tracking-wider">
              <th class="p-3 pl-4">Location</th>
              <th class="p-3">Severity</th>
              <th class="p-3 pr-4">Message</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-outline-variant text-on-surface">
            <tr v-for="(f, i) in result.findings" :key="i" class="hover:bg-surface-container-low/60 transition-colors">
              <td class="p-3 pl-4 font-code-md text-code-md font-semibold text-primary">{{ f.line }}:{{ f.column }}</td>
              <td class="p-3">
                <span class="px-2 py-0.5 rounded text-[10px] font-bold uppercase" :class="f.severity === 'error' ? 'bg-error text-on-error' : 'bg-tertiary-fixed text-on-tertiary-fixed'">{{ f.severity }}</span>
              </td>
              <td class="p-3 pr-4">{{ f.message }} <span class="text-secondary font-code-sm text-[11px]">({{ f.ruleId }})</span></td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </div>
</template>
