<script setup lang="ts">
import type { IsoCharacteristicStatus, IsoCoverage, IsoCoverageCharacteristic, IsoMappingStrength, IsoSignalState } from "~/types/iso25010";

// Where ECQS stands against ISO/IEC 25010 for one run: which characteristics and sub-characteristics have evidence, what
// happened to each signal, and what ECQS cannot assess at all. The standard defines a quality model, not formulas, so the
// wording is "mapped to", never "derived from" or "compliant". Always open, so a PDF export includes it.
const props = defineProps<{
  coverage: IsoCoverage | null | undefined;
  /** Sandbox probe from a Dynamic Analysis run of the same source; supplies the run-time signals a static run cannot measure. */
  probe?: { wallTimeMs: number; peakMemoryMb: number | null; cpuTimeMs: number | null } | null;
}>();

const DIMENSION_LABEL: Record<string, string> = {
  maintainability: "Maintainability",
  architecturalIntegrity: "Architectural Integrity",
  security: "Security",
  testing: "Testing",
  documentation: "Documentation",
  performance: "Complexity",
};
const STRENGTH: Record<IsoMappingStrength, string> = {
  DIRECT: "same characteristic",
  SUB_CHARACTERISTIC: "sub-characteristic",
  PROXY: "proxy",
  ECQS_ADDITION: "ECQS addition, no 25010 attribute",
};
const STATUS: Record<IsoCharacteristicStatus, { text: string; cls: string }> = {
  ASSESSED: { text: "Assessed", cls: "bg-primary-container text-on-primary-container" },
  NOT_APPLICABLE_TO_INPUT: { text: "N/A", cls: "bg-surface-container-high text-on-surface-variant" },
  ASSESSED_PARTIALLY: { text: "Assessed in part", cls: "bg-primary-container text-on-primary-container" },
  NOT_MEASURED_THIS_RUN: { text: "Skip", cls: "bg-error-container text-on-error-container" },
  PLANNED: { text: "Planned, not built", cls: "bg-tertiary-fixed text-on-tertiary-fixed" },
  NOT_ASSESSABLE_BY_METHOD: { text: "Not assessable from code", cls: "bg-surface-container-high text-on-surface-variant" },
};
const DEFERRED = "Measured by Dynamic Analysis";
const GENERIC_REASON = /^Not produced by (the Workspace|this) analysis$/;
// One word per signal: Measured, N/A (nothing to evaluate in this input), Skip (cannot be measured here) or Deferred (another run measures it).
const isDeferred = (x: { state: IsoSignalState; reason?: string }) => x.state === "NOT_APPLICABLE" && x.reason?.startsWith(DEFERRED) === true;
const signalLabel = (x: { state: IsoSignalState; reason?: string }) => (x.state === "ASSESSED" ? "Measured" : x.state === "FAILED_TO_EXTRACT" ? "Skip" : isDeferred(x) ? "Deferred" : "N/A");
const signalGlyph = (x: { state: IsoSignalState; reason?: string }) => (x.state === "ASSESSED" ? "✓" : x.state === "FAILED_TO_EXTRACT" ? "✗" : isDeferred(x) ? "…" : "·");
const signalClass = (x: { state: IsoSignalState; reason?: string }) => (x.state === "ASSESSED" ? "text-primary" : x.state === "FAILED_TO_EXTRACT" ? "text-error" : "text-on-surface-variant");
// A one-line explainer only where the label alone would leave the reader guessing.
const signalNote = (x: { state: IsoSignalState; reason?: string }) =>
  isDeferred(x) ? "run Dynamic Analysis" : x.reason && !GENERIC_REASON.test(x.reason) ? x.reason : "";

// Signals that only Repo Analysis produces say nothing about a Workspace run, so they are left out of this view. Older stored
// runs still carry them, and without them a characteristic whose every remaining sub-characteristic was measured is "Assessed".
const REPO_ONLY = "Repo Analysis only";
const probeReading = (name: string): string | null => {
  const p = props.probe;
  if (!p) return null;
  if (name === "wallTimeMs") return `${p.wallTimeMs} ms`;
  if (name === "peakMemoryMb" && p.peakMemoryMb != null) return `peak ${p.peakMemoryMb} MB${p.cpuTimeMs != null ? `, cpu ${p.cpuTimeMs} ms` : ""}`;
  return null;
};
const characteristics = computed<IsoCoverageCharacteristic[]>(() =>
  (props.coverage?.characteristics ?? []).map((c) => {
    let overlaid = false;
    const subs = c.subs.map((s) => {
      const signals = s.signals
        .filter((x) => x.reason !== REPO_ONLY)
        .map((x) => {
          const reading = x.state === "NOT_APPLICABLE" ? probeReading(x.name) : null;
          if (!reading) return x;
          overlaid = true;
          return { ...x, state: "ASSESSED" as const, reason: reading };
        });
      return { ...s, signals, assessed: s.assessed || signals.some((x) => x.state === "ASSESSED") };
    });
    const attempted = subs.filter((s) => s.signals.some((x) => x.state !== "NOT_APPLICABLE"));
    const assessedSubs = subs.filter((s) => s.assessed).length;
    const status = overlaid ? (attempted.every((s) => s.assessed) ? "ASSESSED" : "ASSESSED_PARTIALLY") : c.status === "ASSESSED_PARTIALLY" && attempted.every((s) => s.assessed) ? "ASSESSED" : c.status;
    return { ...c, status, assessedSubs: overlaid ? assessedSubs : c.assessedSubs, subs };
  })
);
const assessedTotal = computed(() => {
  const base = props.coverage?.totals.assessed ?? 0;
  if (!props.probe) return base;
  const before = props.coverage?.characteristics.reduce((n, c) => n + c.assessedSubs, 0) ?? 0;
  return base - before + characteristics.value.reduce((n, c) => n + c.assessedSubs, 0);
});

// A characteristic whose only signals come from Dynamic Analysis is not "N/A": another run measures it.
const statusText = (c: IsoCoverageCharacteristic) =>
  c.status === "NOT_APPLICABLE_TO_INPUT" && c.subs.some((s) => s.signals.some(isDeferred)) ? "Deferred" : STATUS[c.status].text;

const characteristicName = (id: string) => props.coverage?.characteristics.find((c) => c.id === id)?.name ?? id;
const subName = (id: string | null) => (id ? (props.coverage?.characteristics.flatMap((c) => c.subs).find((s) => s.id === id)?.name ?? id) : null);

// A characteristic with nothing ECQS can reach is shown as one line, so the panel stays readable.
const isBeyondReach = (c: IsoCoverageCharacteristic) => c.status === "NOT_ASSESSABLE_BY_METHOD";
const unverifiedCount = computed(() => props.coverage?.characteristics.flatMap((c) => c.subs).filter((s) => !s.verified).length ?? 0);
</script>

<template>
  <section v-if="coverage" class="border-b border-outline-variant" aria-label="ISO/IEC 25010 coverage">
    <div class="px-4 py-1.5 bg-surface-container-low text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider">
      ISO/IEC 25010:{{ coverage.edition }} coverage
    </div>
    <div class="p-4 space-y-4 text-body-sm">
      <p class="text-on-surface">ECQS <strong>maps</strong> its signals onto ISO/IEC 25010 as indirect indicators (proxies). This is alignment, not compliance.</p>

      <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div class="bg-surface-container-low rounded-lg p-3">
          <div class="text-[22px] leading-7 font-bold text-on-surface">{{ assessedTotal }}<span class="text-body-sm font-normal text-on-surface-variant"> of {{ coverage.totals.subCharacteristics }}</span></div>
          <div class="text-[11px] text-on-surface-variant">sub-characteristics with evidence in this run</div>
        </div>
        <div class="bg-surface-container-low rounded-lg p-3">
          <div class="text-[22px] leading-7 font-bold text-on-surface">{{ coverage.totals.implemented }}</div>
          <div class="text-[11px] text-on-surface-variant">have at least one ECQS signal</div>
        </div>
        <div class="bg-surface-container-low rounded-lg p-3">
          <div class="text-[22px] leading-7 font-bold text-on-surface">{{ coverage.totals.planned }}</div>
          <div class="text-[11px] text-on-surface-variant">reachable, not built yet</div>
        </div>
        <div class="bg-surface-container-low rounded-lg p-3">
          <div class="text-[22px] leading-7 font-bold text-on-surface">{{ coverage.totals.outOfScope }}</div>
          <div class="text-[11px] text-on-surface-variant">not assessable from code</div>
        </div>
      </div>

      <div>
        <h4 class="font-label-caps text-label-caps uppercase text-secondary mb-1">Where each ECQS dimension sits in the standard</h4>
        <div class="overflow-x-auto rounded-lg border border-outline-variant">
          <table class="w-full text-left text-[12px]">
            <thead class="bg-surface-container-low text-secondary font-label-caps text-label-caps uppercase">
              <tr><th class="px-3 py-1.5">ECQS dimension</th><th class="px-3 py-1.5">ISO/IEC 25010</th><th class="px-3 py-1.5">Relationship</th></tr>
            </thead>
            <tbody class="divide-y divide-outline-variant">
              <tr v-for="d in coverage.dimensions" :key="d.dimension" class="align-top">
                <td class="px-3 py-1.5 font-semibold text-on-surface whitespace-nowrap">{{ DIMENSION_LABEL[d.dimension] ?? d.dimension }}</td>
                <td class="px-3 py-1.5 text-on-surface whitespace-nowrap">{{ characteristicName(d.characteristicId) }}<template v-if="d.subId"> › {{ subName(d.subId) }}</template></td>
                <td class="px-3 py-1.5 text-on-surface-variant"><span class="font-semibold text-on-surface">{{ STRENGTH[d.strength] }}.</span> {{ d.note }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="space-y-2">
        <h4 class="font-label-caps text-label-caps uppercase text-secondary">The eight characteristics</h4>
        <div v-for="c in characteristics" :key="c.id" class="rounded-lg border border-outline-variant bg-surface-container-low">
          <div class="px-3 py-2 flex flex-wrap items-center gap-2">
            <span class="font-semibold text-on-surface">{{ c.name }}</span>
            <span v-if="c.name2023" class="text-[11px] text-on-surface-variant">(2023: {{ c.name2023 }}, unverified)</span>
            <span class="px-2 py-0.5 rounded text-[10px] font-code-sm font-semibold uppercase" :class="STATUS[c.status].cls">{{ statusText(c) }}</span>
            <span class="text-[11px] text-on-surface-variant ml-auto">{{ c.assessedSubs }} of {{ c.totalSubs }} sub-characteristics with evidence</span>
          </div>
          <ul v-if="!isBeyondReach(c)" class="px-3 pb-2 space-y-1.5">
            <li v-for="s in c.subs" :key="s.id" class="text-[12px]">
              <div class="flex flex-wrap items-baseline gap-x-2">
                <span class="font-semibold text-on-surface">{{ s.name }}<sup v-if="!s.verified" class="text-on-surface-variant" title="Name not confirmed against an openable source">†</sup></span>
                <span v-if="s.name2023" class="text-[11px] text-on-surface-variant">(2023: {{ s.name2023 }})</span>
                <span v-if="s.assessability !== 'IMPLEMENTED'" class="text-[11px] text-on-surface-variant">{{ s.assessability === "PLANNED" ? "Planned" : "Out of scope" }}: {{ s.assessabilityNote }}</span>
              </div>
              <ul v-if="s.signals.length" class="ml-3 mt-0.5 space-y-0.5">
                <li v-for="sig in s.signals" :key="sig.name" class="flex flex-wrap items-baseline gap-x-2 font-code-sm text-[11px]">
                  <span :class="signalClass(sig)" :aria-label="signalLabel(sig)">{{ signalGlyph(sig) }}</span>
                  <span class="text-on-surface">{{ sig.name }}</span>
                  <span class="font-semibold" :class="signalClass(sig)">{{ signalLabel(sig) }}</span>
                  <span v-if="signalNote(sig)" class="text-on-surface-variant">· {{ signalNote(sig) }}</span>
                </li>
              </ul>
            </li>
          </ul>
          <p v-else class="px-3 pb-2 text-[12px] text-on-surface-variant">
            Not assessable from source code: {{ c.subs.map((s) => s.name).join(", ") }}. These need requirements, users or a running environment.
          </p>
        </div>
      </div>

      <ul class="text-[11px] text-on-surface-variant space-y-0.5 list-disc pl-4">
        <li v-for="n in coverage.notes" :key="n">{{ n }}</li>
        <li v-if="unverifiedCount">† {{ unverifiedCount }} sub-characteristic names have not been confirmed against an openable source and must be checked against the purchased standard.</li>
      </ul>
    </div>
  </section>
</template>
