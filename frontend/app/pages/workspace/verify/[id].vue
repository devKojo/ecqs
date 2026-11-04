<script setup lang="ts">
import type { Trace, TraceRuleRecord, VerifyResult } from "~/types/trace";
import { shortHash } from "~/utils/trace";

definePageMeta({ middleware: "auth", layout: "app" });
useHead({ title: "Verify Trace | ECQS" });

// The trace verification page: the rulebook a run applied, a live re-check of its hash chain and formulas, and the proof
// export. Everything shown is read from the stored trace or recomputed by the server from stored inputs. Nothing here
// is decorative: a number that the system does not produce is not on this page.
const route = useRoute();
const id = route.params.id as string;
const { load, verify, exportProof } = useTrace();

const trace = ref<Trace | null>(null);
const verification = ref<VerifyResult | null>(null);
const loading = ref(true);
const problem = ref<"" | "missing" | "legacy" | "error">("");
const problemText = ref("");
const verifying = ref(false);
const verifyError = ref("");

async function loadTrace() {
  loading.value = true;
  problem.value = "";
  try {
    trace.value = await load(id);
    await runVerify();
  } catch (err) {
    const e = err as { status?: number; message?: string };
    if (e.status === 404) {
      // The server says "created before tracing" for a real run without a trace, and "not found" otherwise.
      problem.value = /before tracing/i.test(e.message ?? "") ? "legacy" : "missing";
    } else {
      problem.value = "error";
      problemText.value = e.message ?? "Couldn't load this trace.";
    }
  } finally {
    loading.value = false;
  }
}

async function runVerify() {
  if (verifying.value) return;
  verifying.value = true;
  verifyError.value = "";
  try {
    verification.value = await verify(id);
  } catch (err) {
    verifyError.value = err instanceof Error ? err.message : "Verification failed";
  } finally {
    verifying.value = false;
  }
}

const verifyRef = ref<HTMLElement | null>(null);
const searchRef = ref<HTMLInputElement | null>(null);

// ---- rulebook table ----
type RuleFilter = "all" | "flag" | "ok" | "ignore";
const filter = ref<RuleFilter>("all");
const search = ref("");
const expanded = reactive(new Set<string>());

const rules = computed(() => trace.value?.rulebook.rules ?? []);
// A rule that fired decided on at least one case. One that did not apply (no rules for the language, no manifest) did not
// look, which is different from looking and finding nothing.
const isFlagged = (r: TraceRuleRecord) => r.applied && r.fired > 0;
const isPassed = (r: TraceRuleRecord) => r.applied && r.fired === 0;
const isNotApplied = (r: TraceRuleRecord) => !r.applied;
const counts = computed(() => ({
  all: rules.value.length,
  flag: rules.value.filter(isFlagged).length,
  ok: rules.value.filter(isPassed).length,
  ignore: rules.value.filter(isNotApplied).length,
  notMeasured: rules.value.filter((r) => !r.applied && r.decision === "none").length,
}));
const FILTERS: { key: RuleFilter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "flag", label: "Fired" },
  { key: "ok", label: "Passed" },
  { key: "ignore", label: "Not applied" },
];
const visibleRules = computed(() => {
  const q = search.value.trim().toLowerCase();
  return rules.value.filter((r) => {
    if (filter.value === "flag" && !isFlagged(r)) return false;
    if (filter.value === "ok" && !isPassed(r)) return false;
    if (filter.value === "ignore" && !isNotApplied(r)) return false;
    return !q || [r.id, r.group, r.statement, r.formula ?? ""].some((t) => t.toLowerCase().includes(q));
  });
});

function toggle(ruleId: string) {
  if (expanded.has(ruleId)) expanded.delete(ruleId);
  else expanded.add(ruleId);
}
const evaluatedText = (r: TraceRuleRecord) => {
  if (!r.applied) return r.note ?? "not applied";
  if (r.evaluated === null) return `${r.fired} fired`;
  return `${r.evaluated} evaluated${r.fired ? ` · ${r.fired} fired` : ""}`;
};

// ---- proof export ----
const proofOpen = ref(false);
const exporting = ref(false);
const exportError = ref("");
const integrityFailed = computed(() => verification.value !== null && !verification.value.ok);
const exportBlockedWhy = computed(() => (!trace.value?.saved ? "This run was not saved, so there is nothing durable to export" : integrityFailed.value ? "Integrity check failed, so the proof cannot be exported" : ""));

async function downloadProof() {
  if (exporting.value || !trace.value || exportBlockedWhy.value) return;
  exporting.value = true;
  exportError.value = "";
  try {
    const blob = await exportProof(id);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ecqs-trace-${trace.value.prompt.split(" ")[1] ?? trace.value.traceId}-${shortHash(trace.value.rootHash).slice(0, 4)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    proofOpen.value = false;
  } catch (err) {
    exportError.value = err instanceof Error ? err.message : "Export failed";
  } finally {
    exporting.value = false;
  }
}

// Shortcuts from the design: b jumps to the rulebook search, v re-runs verification, x opens the proof export.
function onKey(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey || !trace.value) return;
  const tag = (document.activeElement?.tagName ?? "").toLowerCase();
  if (tag === "input" || tag === "textarea" || proofOpen.value) return;
  if (e.key === "b") {
    searchRef.value?.focus();
    searchRef.value?.scrollIntoView({ block: "center", behavior: "smooth" });
  } else if (e.key === "v") {
    verifyRef.value?.scrollIntoView({ block: "start", behavior: "smooth" });
    runVerify();
  } else if (e.key === "x") proofOpen.value = true;
  else return;
  e.preventDefault();
}

onMounted(() => {
  loadTrace();
  window.addEventListener("keydown", onKey);
});
onBeforeUnmount(() => window.removeEventListener("keydown", onKey));

const runLabel = computed(() => trace.value?.prompt.split(" ")[1] ?? id.slice(0, 8));
const breadcrumbs = computed(() => [
  { label: "Workspace", to: "/workspace/compare" },
  { label: "History", to: "/workspace/history" },
  { label: runLabel.value, to: `/workspace/history/${id}` },
  { label: "Trace verification" },
]);
</script>

<template>
  <div class="max-w-[1100px] mx-auto space-y-4">
    <AppBreadcrumbs :items="breadcrumbs" />

    <div v-if="loading" class="space-y-4 animate-pulse" role="status" aria-label="Loading trace">
      <div class="h-9 w-72 rounded bg-surface-container-highest" />
      <div class="h-24 rounded-lg bg-surface-container" />
      <div class="h-64 rounded-lg bg-surface-container" />
    </div>

    <div v-else-if="problem" class="bg-surface-container border border-outline-variant rounded-xl p-8 text-center space-y-2" role="alert">
      <p class="text-body-md text-on-surface">
        {{ problem === "legacy" ? "This run was created before tracing, so it has no trace to verify." : problem === "missing" ? "This run doesn't exist, or it isn't yours." : problemText }}
      </p>
      <div class="flex items-center justify-center gap-4">
        <button v-if="problem === 'error'" class="px-3 py-1.5 rounded-lg border border-outline-variant text-body-sm font-medium hover:bg-surface-container-high" @click="loadTrace">Try again</button>
        <NuxtLink to="/workspace/history" class="text-primary hover:underline text-body-sm">Back to History</NuxtLink>
      </div>
    </div>

    <template v-else-if="trace">
      <!-- Header -->
      <div class="bg-surface-container rounded-xl border border-outline-variant p-container-padding flex flex-col gap-3">
        <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div class="flex items-center gap-3 flex-wrap">
            <h1 class="font-headline-md text-headline-md text-on-surface flex items-center gap-2">
              <span class="material-symbols-outlined text-primary text-[24px]">gavel</span>
              Trace verification
            </h1>
            <span class="font-code-md text-code-md text-primary bg-primary-fixed/30 px-2.5 py-0.5 rounded font-medium" :title="trace.rulebookHash">rulebook {{ shortHash(trace.rulebookHash) }}</span>
            <span class="text-label-caps font-label-caps bg-surface-container-high text-on-surface px-2 py-0.5 rounded uppercase">{{ trace.kind }}</span>
            <span v-if="!trace.saved" class="text-label-caps font-label-caps bg-error-container text-on-error-container px-2 py-0.5 rounded uppercase">not saved</span>
          </div>
          <div class="flex items-center gap-2 flex-wrap">
            <NuxtLink :to="{ path: `/workspace/history/${id}`, query: { view: 'trace' } }" class="px-3 py-1.5 rounded-lg border border-outline-variant text-on-surface hover:bg-surface-container-high text-body-sm font-medium flex items-center gap-1.5">
              <span class="material-symbols-outlined text-[16px]">terminal</span>
              Open the log
            </NuxtLink>
            <button
              class="px-3 py-1.5 bg-primary text-on-primary rounded-lg hover:bg-primary-container transition-colors text-body-sm font-medium flex items-center gap-1.5 shadow-sm"
              @click="proofOpen = true"
            >
              <span class="material-symbols-outlined text-[16px]">file_download</span>
              Export proof (x)
            </button>
          </div>
        </div>
        <p class="text-body-sm text-on-surface-variant">
          Every deterministic rule applied in <span class="font-code-sm text-on-surface font-semibold">{{ runLabel }}</span>, stored with the run so it shows the rules as they were when it ran.
          <template v-if="trace.source"> Source {{ trace.source.language }} · {{ trace.source.lines }} lines · raw {{ shortHash(trace.source.rawHash) }} · canonical {{ shortHash(trace.source.canonicalHash) }}.</template>
        </p>
        <p class="font-code-sm text-code-sm text-on-surface">{{ trace.result }}</p>
      </div>

      <!-- Stat cards: only figures the system produces -->
      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div class="p-4 bg-surface-container-low rounded-lg border border-outline-variant">
          <div class="flex items-center justify-between text-on-surface-variant"><span class="text-label-caps font-label-caps uppercase">Rules applied</span><span class="material-symbols-outlined text-[18px] text-primary">rule</span></div>
          <div class="mt-2 flex items-baseline gap-2"><span class="text-[30px] leading-[38px] font-bold text-on-surface">{{ counts.all - counts.ignore }}</span><span class="font-code-sm text-code-sm text-on-surface-variant">of {{ counts.all }} recorded</span></div>
        </div>
        <div class="p-4 rounded-lg border" :class="counts.flag ? 'bg-tertiary-fixed border-tertiary/30' : 'bg-surface-container-low border-outline-variant'">
          <div class="flex items-center justify-between" :class="counts.flag ? 'text-on-tertiary-fixed-variant' : 'text-on-surface-variant'"><span class="text-label-caps font-label-caps uppercase">Rules that fired</span><span class="material-symbols-outlined text-[18px]" :class="counts.flag ? 'text-tertiary' : 'text-primary'">warning</span></div>
          <div class="mt-2 flex items-baseline gap-2"><span class="text-[30px] leading-[38px] font-bold" :class="counts.flag ? 'text-on-tertiary-fixed' : 'text-on-surface'">{{ counts.flag }}</span><span class="font-code-sm text-code-sm" :class="counts.flag ? 'text-on-tertiary-fixed-variant' : 'text-on-surface-variant'">decided on at least one case</span></div>
        </div>
        <div class="p-4 rounded-lg border" :class="counts.notMeasured ? 'bg-error-container/30 border-error/30' : 'bg-surface-container-low border-outline-variant'">
          <div class="flex items-center justify-between text-on-surface-variant"><span class="text-label-caps font-label-caps uppercase">Not measured</span><span class="material-symbols-outlined text-[18px]" :class="counts.notMeasured ? 'text-error' : 'text-primary'">report</span></div>
          <div class="mt-2 flex items-baseline gap-2"><span class="text-[30px] leading-[38px] font-bold text-on-surface">{{ counts.notMeasured }}</span><span class="font-code-sm text-code-sm text-on-surface-variant">could not look</span></div>
        </div>
        <div class="p-4 bg-surface-container-high rounded-lg border border-outline-variant">
          <div class="flex items-center justify-between text-on-surface-variant"><span class="text-label-caps font-label-caps uppercase">Hash chain</span><span class="material-symbols-outlined text-[18px] text-on-surface">hub</span></div>
          <div class="mt-2 flex items-baseline gap-2"><span class="text-[30px] leading-[38px] font-bold text-on-surface">{{ trace.events?.length ?? 0 }}</span><span class="font-code-sm text-code-sm text-on-surface-variant">events</span></div>
          <span class="font-code-sm text-code-sm text-on-surface font-semibold block truncate select-all" :title="trace.rootHash">root {{ shortHash(trace.rootHash) }}</span>
        </div>
      </div>

      <IsoCoveragePanel v-if="trace.iso25010" :coverage="trace.iso25010" class="bg-surface-container rounded-xl border border-outline-variant overflow-hidden" />

      <!-- Rulebook -->
      <section class="bg-surface-container rounded-xl border border-outline-variant overflow-hidden" aria-label="Rulebook">
        <div class="p-container-padding pb-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div class="relative flex-1 max-w-lg">
            <span class="material-symbols-outlined absolute left-3 top-2 text-[18px] text-outline">search</span>
            <input
              ref="searchRef"
              v-model="search"
              type="search"
              :placeholder="`Search ${counts.all} rules by id, group or statement…  (b)`"
              aria-label="Search rules"
              class="w-full bg-surface-container-low border border-outline-variant pl-9 pr-4 py-1.5 rounded-lg font-code-sm text-code-sm text-on-surface placeholder:text-on-surface-variant outline-none focus:border-primary"
            >
          </div>
          <div class="flex items-center gap-2 flex-wrap" role="group" aria-label="Filter rules">
            <button
              v-for="f in FILTERS"
              :key="f.key"
              :aria-pressed="filter === f.key"
              class="px-3 py-1 rounded-full text-label-caps font-label-caps uppercase transition-colors"
              :class="filter === f.key ? 'bg-primary text-on-primary shadow-sm' : 'bg-surface-container-high text-on-surface-variant hover:bg-surface-container-highest'"
              @click="filter = f.key"
            >
              {{ f.label }} ({{ counts[f.key === "ignore" ? "ignore" : f.key] }})
            </button>
          </div>
        </div>
        <div class="overflow-x-auto">
          <table class="w-full text-left text-body-sm">
            <thead class="bg-surface-container-high text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider">
              <tr>
                <th class="py-2.5 px-4">Rule</th>
                <th class="py-2.5 px-4">Statement &amp; formula</th>
                <th class="py-2.5 px-4">Cases</th>
                <th class="py-2.5 px-4">Decision</th>
                <th class="py-2.5 px-4 text-right">Version · hash</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-outline-variant/60 font-code-sm text-code-sm text-on-surface">
              <template v-for="r in visibleRules" :key="r.id">
                <tr :class="isFlagged(r) ? 'bg-tertiary-fixed/20' : isNotApplied(r) ? 'opacity-70' : ''">
                  <td class="py-2.5 px-4 align-top">
                    <button class="flex items-center gap-2 text-left w-full" :aria-expanded="expanded.has(r.id)" :aria-label="`${r.id}, ${expanded.has(r.id) ? 'collapse' : 'expand'} definition`" @click="toggle(r.id)">
                      <span
                        class="w-5 h-5 rounded-full flex items-center justify-center font-bold text-[12px] shrink-0"
                        :class="r.applied ? 'bg-surface-container-highest text-primary' : r.decision === 'none' ? 'bg-error text-on-error' : 'bg-surface-container-highest text-outline'"
                        aria-hidden="true"
                        >{{ r.applied ? "✓" : r.decision === "none" ? "✗" : "·" }}</span
                      >
                      <span class="font-semibold">{{ r.id }}</span>
                      <span class="material-symbols-outlined text-[16px] text-on-surface-variant transition-transform" :class="expanded.has(r.id) ? 'rotate-180' : ''" aria-hidden="true">expand_more</span>
                    </button>
                    <span class="sr-only">{{ r.applied ? "applied" : r.decision === "none" ? "not measured" : "not applicable" }}</span>
                  </td>
                  <td class="py-2.5 px-4 align-top">
                    <span class="text-on-surface">{{ r.statement }}</span>
                    <span v-if="r.formula" class="block text-primary mt-0.5">{{ r.formula }}</span>
                  </td>
                  <td class="py-2.5 px-4 align-top text-on-surface-variant whitespace-nowrap">{{ evaluatedText(r) }}</td>
                  <td class="py-2.5 px-4 align-top">
                    <span
                      class="px-2 py-0.5 rounded text-label-caps font-label-caps uppercase"
                      :class="r.decision === 'flag' ? 'bg-tertiary-container text-on-tertiary-container' : r.decision === 'info' ? 'bg-primary-fixed text-on-primary-fixed-variant' : 'bg-surface-container-high text-on-surface-variant'"
                      >{{ r.decision }}</span
                    >
                  </td>
                  <td class="py-2.5 px-4 align-top text-right text-on-surface-variant text-[11px]" :title="r.hash">{{ r.version }} · {{ shortHash(r.hash) }}</td>
                </tr>
                <tr v-if="expanded.has(r.id)" class="bg-surface-container-low">
                  <td colspan="5" class="p-4">
                    <div class="grid grid-cols-1 md:grid-cols-2 gap-3 font-body-sm">
                      <div class="p-3 rounded-lg bg-surface-container-lowest border border-outline-variant">
                        <span class="text-label-caps font-label-caps text-on-surface-variant uppercase">Stored definition · {{ r.group }}</span>
                        <p class="text-body-md text-on-surface mt-1">{{ r.statement }}</p>
                        <pre v-if="r.formula" class="mt-2 p-2 rounded bg-[#1e1e1e] text-emerald-400 font-code-sm text-code-sm whitespace-pre-wrap">{{ r.formula }}</pre>
                      </div>
                      <dl class="p-3 rounded-lg bg-surface-container-lowest border border-outline-variant font-code-sm text-code-sm grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                        <dt class="text-on-surface-variant">version</dt><dd>{{ r.version }}</dd>
                        <dt class="text-on-surface-variant">hash</dt><dd class="break-all select-all">{{ r.hash }}</dd>
                        <dt class="text-on-surface-variant">implementation</dt><dd class="break-all select-all">{{ r.path }}</dd>
                        <template v-if="r.evaluated !== null"><dt class="text-on-surface-variant">evaluated</dt><dd>{{ r.evaluated }} · {{ r.fired }} fired<template v-if="r.hidden"> · {{ r.hidden }} not drawn in the log</template></dd></template>
                        <template v-else><dt class="text-on-surface-variant">evaluated</dt><dd>not reported: this detector does not say how many candidates it examined</dd></template>
                        <template v-if="r.listHash"><dt class="text-on-surface-variant">case list hash</dt><dd class="break-all select-all">{{ r.listHash }}</dd></template>
                        <template v-if="r.note"><dt class="text-on-surface-variant">note</dt><dd>{{ r.note }}</dd></template>
                      </dl>
                    </div>
                  </td>
                </tr>
              </template>
              <tr v-if="!visibleRules.length"><td colspan="5" class="py-6 px-4 text-center text-on-surface-variant">No rules match.</td></tr>
            </tbody>
          </table>
        </div>
      </section>

      <!-- Live verification -->
      <section ref="verifyRef" class="bg-surface-container rounded-xl border border-outline-variant p-container-padding space-y-3" aria-label="Verification">
        <div class="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div class="flex items-center gap-3">
            <div class="w-9 h-9 rounded-lg flex items-center justify-center" :class="verification && !verification.ok ? 'bg-error-container text-on-error-container' : 'bg-primary-container text-on-primary-container'">
              <span class="material-symbols-outlined text-[20px]" :class="verifying ? 'animate-spin' : ''">{{ verifying ? "progress_activity" : verification && !verification.ok ? "gpp_bad" : "verified" }}</span>
            </div>
            <div>
              <div class="font-headline-md text-headline-md text-on-surface" role="status" aria-live="polite">
                <template v-if="verifying">Re-checking…</template>
                <template v-else-if="verifyError">Verification failed to run</template>
                <template v-else-if="verification">VERIFY (v): {{ verification.ok ? "✓" : "✗" }} {{ verification.passed }} of {{ verification.total }} checks passed</template>
              </div>
              <p class="text-body-sm text-on-surface-variant">The server re-checks the hash chain and recomputes the formulas from the stored inputs. A step that used a language model is never recomputed.</p>
            </div>
          </div>
          <button :disabled="verifying" class="px-3 py-1.5 bg-primary text-on-primary rounded-lg hover:bg-primary-container transition-colors text-body-sm font-medium flex items-center gap-1.5 shadow-sm disabled:opacity-60" @click="runVerify">
            <span class="material-symbols-outlined text-[16px]">play_circle</span>
            Re-run verification
          </button>
        </div>
        <p v-if="verifyError" class="text-body-sm text-error" role="alert">{{ verifyError }}</p>
        <ul v-if="verification" class="grid grid-cols-1 md:grid-cols-2 gap-2">
          <li v-for="c in verification.checks" :key="c.id" class="p-3 rounded-lg flex gap-3 items-start border" :class="c.pass ? 'bg-surface-container-low border-outline-variant' : 'bg-error-container/30 border-error/40'">
            <span class="material-symbols-outlined text-[18px] shrink-0" :class="c.pass ? 'text-primary' : 'text-error'" aria-hidden="true">{{ c.pass ? "check_circle" : "cancel" }}</span>
            <div class="min-w-0">
              <span class="font-code-sm text-code-sm font-semibold text-on-surface">{{ c.id }}</span>
              <span class="sr-only">{{ c.pass ? "passed" : "failed" }}</span>
              <p class="font-code-sm text-code-sm text-on-surface-variant break-words">{{ c.detail }}</p>
            </div>
          </li>
        </ul>
      </section>

      <!-- Proof export -->
      <AppModal v-model="proofOpen" title="Export proof" description="One JSON file for audit and archiving" size="md">
        <div class="space-y-3">
          <dl class="p-4 bg-surface-container-low rounded-lg font-code-sm text-code-sm grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
            <dt class="text-on-surface-variant">Run</dt><dd class="text-on-surface font-semibold">{{ runLabel }}</dd>
            <dt class="text-on-surface-variant">Root hash</dt><dd class="text-primary break-all select-all">{{ trace.rootHash }}</dd>
            <dt class="text-on-surface-variant">Rulebook hash</dt><dd class="break-all select-all">{{ trace.rulebookHash }}</dd>
            <dt class="text-on-surface-variant">Contains</dt><dd>{{ counts.all }} rules · {{ trace.events?.length ?? 0 }} chained events · {{ verification?.total ?? 0 }} verification checks</dd>
          </dl>
          <p class="text-body-sm text-on-surface-variant">The log, every rule with its definition, the hashes, the method set and the chain. It holds hashes and sizes only: no source text and no secrets.</p>
          <p v-if="exportBlockedWhy" class="text-body-sm text-error" role="alert">{{ exportBlockedWhy }}</p>
          <p v-if="exportError" class="text-body-sm text-error" role="alert">{{ exportError }}</p>
        </div>
        <template #footer>
          <button class="px-4 py-1.5 rounded-lg bg-surface-container-high text-on-surface hover:bg-surface-container-highest text-body-sm" @click="proofOpen = false">Dismiss</button>
          <button :disabled="exporting || !!exportBlockedWhy" :title="exportBlockedWhy" class="px-4 py-1.5 rounded-lg bg-primary text-on-primary hover:bg-primary-container text-body-sm font-medium flex items-center gap-1.5 disabled:opacity-50" @click="downloadProof">
            <span class="material-symbols-outlined text-[16px]">download</span>
            {{ exporting ? "Building proof…" : "Download proof (.json)" }}
          </button>
        </template>
      </AppModal>
    </template>
  </div>
</template>
