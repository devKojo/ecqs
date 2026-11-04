<script setup lang="ts">
import type { Trace, TraceNode, TraceView, VerifyResult } from "~/types/trace";
import { assignIds, initialOpen, lineText, rulebookNodes, shortHash, visibleRows, withVerification } from "~/utils/trace";

// The Trace (traceability UI spec 3, 5, 6, 8, 9): one terminal-style log that proves how a result was made. It fills the
// results area in place of the report. It is always dark, reads the stored trace as it is, and works entirely by keyboard.
const props = withDefaults(
  defineProps<{
    trace: Trace | null;
    /** The saved run this trace belongs to. Verify and Export need it; null when the run was not saved. */
    runId?: string | null;
    loading?: boolean;
    /** Why there is no trace: a run from before tracing, or one whose trace could not be built. */
    missing?: "legacy" | "unavailable";
  }>(),
  { runId: null, loading: false, missing: "legacy" }
);
const emit = defineEmits<{ "toggle-mode": []; retry: [] }>();

const { verify: verifyRun, exportProof } = useTrace();
const toast = useToast();

const view = ref<TraceView>("log");
const logNodes = ref<TraceNode[]>([]);
const open = ref(new Set<string>());
const cur = ref(0);
const busy = ref<null | "verify" | "export">(null);
const last = ref<null | "verify" | "export">(null);
const verification = ref<VerifyResult | null>(null);
const status = reactive<{ tone: "" | "ok" | "bad" | "run"; text: string; link: { href: string; name: string } | null }>({ tone: "", text: "", link: null });
const announcement = ref("");
const root = ref<HTMLElement | null>(null);
let blobUrl: string | null = null;

// Slow-load messaging (spec 6): the skeleton for up to 3 s, then "loading trace…", then a retry after 10 s.
const slow = ref<"" | "text" | "retry">("");
let slowTimers: ReturnType<typeof setTimeout>[] = [];
watch(
  () => props.loading,
  (loading) => {
    slowTimers.forEach(clearTimeout);
    slowTimers = [];
    slow.value = "";
    if (loading) slowTimers = [setTimeout(() => (slow.value = "text"), 3000), setTimeout(() => (slow.value = "retry"), 10000)];
  },
  { immediate: true }
);

const rb = computed(() => (props.trace ? assignIds(rulebookNodes(props.trace.rulebook.rules), "r") : []));
const rbOpen = ref(new Set<string>());

function load(trace: Trace | null) {
  view.value = "log";
  verification.value = null;
  status.tone = "";
  status.text = "";
  status.link = null;
  if (!trace) {
    logNodes.value = [];
    return;
  }
  // The trace arrives as a reactive store value, which structuredClone cannot copy; a JSON copy of the raw value can.
  logNodes.value = assignIds(JSON.parse(JSON.stringify(toRaw(trace.nodes))) as TraceNode[], "s");
  open.value = initialOpen(logNodes.value);
  rbOpen.value = initialOpen(rb.value);
  // Start on the first failure, so the reason for a ✗ is the first thing read.
  const rows = visibleRows(logNodes.value, open.value);
  const first = rows.findIndex((r) => r.node.t === "check" && r.node.g === "fail");
  cur.value = first >= 0 ? first : 0;
}
watch(() => props.trace, load, { immediate: true });

const activeNodes = computed(() => (view.value === "log" ? logNodes.value : rb.value));
const activeOpen = computed(() => (view.value === "log" ? open.value : rbOpen.value));
const rows = computed(() => visibleRows(activeNodes.value, activeOpen.value));

const integrityFailed = computed(() => verification.value !== null && !verification.value.ok);
const canExport = computed(() => Boolean(props.trace?.saved && props.runId && !integrityFailed.value));
const exportWhy = computed(() => (!props.trace?.saved || !props.runId ? "This run was not saved, so there is nothing durable to export" : integrityFailed.value ? "Integrity check failed, so the proof cannot be exported" : ""));
const promptRight = computed(() => (view.value === "log" ? `rulebook ${shortHash(props.trace?.rulebookHash ?? "")} · ${shortHash(props.trace?.rootHash ?? "")}` : shortHash(props.trace?.rulebookHash ?? "")));

function say(text: string) {
  announcement.value = "";
  setTimeout(() => (announcement.value = text), 30);
}
function setStatus(tone: "" | "ok" | "bad" | "run", text: string, announce?: string) {
  status.tone = tone;
  status.text = text;
  status.link = null;
  if (announce) say(announce);
}

function clamp() {
  if (cur.value >= rows.value.length) cur.value = rows.value.length - 1;
  if (cur.value < 0) cur.value = 0;
}
async function focusCursor() {
  clamp();
  await nextTick();
  const el = root.value?.querySelector<HTMLElement>(".tt-row.cur");
  if (el) {
    el.scrollIntoView({ block: "nearest" });
    // Always called from a key press or click inside the terminal. Re-rendering destroys the row that had focus, which
    // drops focus to <body>, so the cursor row must take it back or the next key press would never arrive.
    el.focus({ preventScroll: true });
  }
}

function toggle(i: number) {
  const row = rows.value[i];
  if (!row?.node.k?.length) return;
  const set = new Set(activeOpen.value);
  if (set.has(row.node.id!)) set.delete(row.node.id!);
  else set.add(row.node.id!);
  if (view.value === "log") open.value = set;
  else rbOpen.value = set;
  focusCursor();
}
function select(i: number) {
  cur.value = i;
  toggle(i);
}
function setView(next: TraceView) {
  view.value = next;
  cur.value = 0;
  say(next === "rulebook" ? "Rulebook" : "Trace log");
  focusCursor();
}

async function verify() {
  if (busy.value || !props.trace) return;
  last.value = "verify";
  if (!props.runId || !props.trace.saved) {
    setStatus("bad", "verify needs a saved run", "Verify unavailable, the run was not saved");
    return;
  }
  busy.value = "verify";
  const node = logNodes.value.find((n) => n.ver);
  if (node) {
    node.run = true;
    node.d = "re-checking…";
  }
  setStatus("run", "re-checking…");
  try {
    const result = await verifyRun(props.runId);
    verification.value = result;
    logNodes.value = assignIds(withVerification(logNodes.value, result), "s");
    if (!result.ok) {
      const set = new Set(open.value);
      logNodes.value.filter((n) => n.ver).forEach((n) => set.add(n.id!));
      open.value = set;
    }
    const failed = result.checks.filter((c) => !c.pass).map((c) => c.id).join(", ");
    setStatus(result.ok ? "ok" : "bad", result.ok ? `hash chain and ${result.passed} of ${result.total} checks recomputed` : `${result.total - result.passed} failed: ${failed}`, result.ok ? `Verify finished, ${result.passed} of ${result.total} passed` : `Verify finished, ${failed} failed`);
  } catch (err) {
    if (node) {
      node.run = false;
      node.d = "not verified";
    }
    setStatus("bad", `${err instanceof Error ? err.message : "verify failed"} · retry (r)`, "Verify failed");
  } finally {
    busy.value = null;
  }
}

async function exportIt() {
  if (busy.value || !props.trace) return;
  last.value = "export";
  if (!canExport.value) {
    setStatus("bad", exportWhy.value, "Export is not available");
    return;
  }
  busy.value = "export";
  setStatus("run", "building proof");
  try {
    const blob = await exportProof(props.runId!);
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    blobUrl = URL.createObjectURL(blob);
    setStatus("ok", "proof ready · ", "Proof ready");
    status.link = { href: blobUrl, name: `ecqs-trace-${props.trace.prompt.split(" ")[1] ?? props.trace.traceId}-${shortHash(props.trace.rootHash).slice(0, 4)}.json` };
  } catch (err) {
    setStatus("bad", `${err instanceof Error ? err.message : "export failed"} · retry (r)`, "Export failed");
  } finally {
    busy.value = null;
  }
}
const retry = () => (last.value === "export" ? exportIt() : last.value === "verify" ? verify() : setStatus("", "nothing to retry"));

async function copyLine() {
  const row = rows.value[cur.value];
  if (!row) return;
  try {
    await navigator.clipboard.writeText(lineText(row.node));
    setStatus("", "copied line", "Line copied");
  } catch {
    setStatus("bad", "copy unavailable");
    toast.push("Copy is not available in this browser", { tone: "error" });
  }
}

function move(by: number) {
  cur.value = Math.max(0, Math.min(cur.value + by, rows.value.length - 1));
  focusCursor();
}

// Keys (spec 8). The cursor row is the focus indicator.
function onKey(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key;
  let handled = true;
  if (k === "t") emit("toggle-mode");
  else if (!props.trace) handled = false;
  else if (k === "ArrowDown") move(1);
  else if (k === "ArrowUp") move(-1);
  else if (k === "Enter") toggle(cur.value);
  else if (k === "ArrowRight") {
    const r = rows.value[cur.value];
    if (r?.node.k?.length && !activeOpen.value.has(r.node.id!)) toggle(cur.value);
  } else if (k === "ArrowLeft") {
    const r = rows.value[cur.value];
    if (r && activeOpen.value.has(r.node.id!)) toggle(cur.value);
  } else if (k === "b") setView(view.value === "log" ? "rulebook" : "log");
  else if (k === "c") copyLine();
  else if (k === "v") verify();
  else if (k === "x") exportIt();
  else if (k === "r") retry();
  else if (k === "Escape") {
    if (view.value === "rulebook") setView("log");
    else {
      open.value = new Set();
      focusCursor();
    }
  } else handled = false;
  if (handled) e.preventDefault();
}

onBeforeUnmount(() => {
  slowTimers.forEach(clearTimeout);
  if (blobUrl) URL.revokeObjectURL(blobUrl);
});

const skeletonWidths = Array.from({ length: 9 }, (_, i) => 40 + ((i * 37) % 50));
const missingText = computed(() => (props.missing === "legacy" ? "· no trace · created before tracing" : "· no trace · it could not be built for this run"));
</script>

<template>
  <section ref="root" class="tt" aria-label="Trace" @keydown="onKey">
    <div class="tt-prompt">
      <span>$ {{ view === "log" ? (trace?.prompt ?? "trace") : `${trace?.prompt.split(" ")[1] ?? "trace"} › rulebook` }}</span>
      <span class="r">{{ trace ? promptRight : "" }}</span>
    </div>

    <div v-if="loading" class="tt-scroll" aria-busy="true">
      <div v-for="(w, i) in skeletonWidths" :key="i" class="tt-sk" :style="{ width: `${w}%` }" />
      <div v-if="slow" class="tt-row" style="padding-left: 12px">
        <span class="tt-gl run"><TraceSpinner /></span>
        <span class="tt-dt">loading trace…</span>
        <button v-if="slow === 'retry'" type="button" class="tt-btn" @click="emit('retry')">retry</button>
      </div>
    </div>

    <div v-else-if="!trace" class="tt-scroll" role="status">
      <div class="tt-row" style="padding-left: 12px"><span class="tt-caret" /><span class="tt-gl dim">·</span><span class="tt-dt dim">{{ missingText }}</span></div>
    </div>

    <div v-else class="tt-scroll" role="list" aria-label="Trace log" tabindex="-1">
      <TraceRulebook v-if="view === 'rulebook'" :head="trace.rulebook.head" :rows="rows" :open="rbOpen" :cursor="cur" @select="select" />
      <template v-else>
        <TraceLine v-for="(r, i) in rows" :key="r.node.id" :node="r.node" :depth="r.depth" :open="open.has(r.node.id!)" :current="i === cur" :index="i" @select="select" />
      </template>
    </div>

    <div v-if="trace && view === 'log'" class="tt-result"><span class="lb">RESULT</span><span>{{ trace.result }}</span></div>

    <div v-if="trace" class="tt-foot">
      <button type="button" class="tt-btn" :disabled="busy !== null" @click="verify">[v] verify</button>
      <button type="button" class="tt-btn" :disabled="busy !== null || !canExport" :title="exportWhy" @click="exportIt">[x] export proof</button>
      <button type="button" class="tt-btn" @click="setView(view === 'log' ? 'rulebook' : 'log')">{{ view === "log" ? "[b] rulebook" : "[b] back to log" }}</button>
      <span class="tt-status" :class="status.tone" aria-live="polite">
        <TraceProgressBar v-if="busy === 'export'" label="Building proof" />
        <template v-else-if="status.tone === 'run'"><TraceSpinner :offset="3" /> </template>
        <template v-else-if="status.tone === 'ok'">✓ </template>
        <template v-else-if="status.tone === 'bad'">✗ </template>
        {{ status.text }}<a v-if="status.link" :href="status.link.href" :download="status.link.name">download</a>
      </span>
      <span class="tt-cnt"><span style="color: #4ade80">{{ trace.counts.p }} ✓</span>  <span style="color: #f87171">{{ trace.counts.f }} ✗</span></span>
    </div>
    <div v-if="trace" class="tt-hints">↑↓ move · Enter expand · ← collapse · t report/trace · b rulebook · c copy · v verify · x export · r retry · Esc</div>
    <div class="sr-only" aria-live="polite">{{ announcement }}</div>
  </section>
</template>

<style>
/* Terminal tokens (traceability UI spec 9): always dark, in both app themes. The border is needed: against a dark page
   the panel alone is only 1.1:1. */
.tt { --bg: #0b0f14; --bd: #374151; --fg: #e5e7eb; --dim: #9ca3af; --ok: #4ade80; --bad: #f87171; --run: #67e8f9; --prompt: #93c5fd; --cur: #1f2937;
  background: var(--bg); border: 1px solid var(--bd); border-radius: 8px; color: var(--fg); min-width: 0;
  font: 13px/20px "JetBrains Mono", ui-monospace, Menlo, Consolas, monospace; font-variant-numeric: tabular-nums; font-feature-settings: "liga" 0, "calt" 0; }
/* The terminal no longer scrolls on its own: a box inside the page's scroll area made two scrollbars. The page (or the
   drawer) scrolls it. A row moved to by the keyboard keeps clear of the fixed action bar on the workspace page, which
   publishes its height as --action-bar-h; elsewhere the variable is unset and the margin is just a little air. */
.tt-scroll { padding: 8px 0; }
.tt-row { scroll-margin-block: 8px calc(var(--action-bar-h, 0px) + 12px); display: flex; align-items: flex-start; gap: 8px; padding-right: 12px; min-height: 20px; cursor: default; }
.tt-row.exp { cursor: pointer; }
.tt-row.cur { background: var(--cur); outline: 2px solid var(--prompt); outline-offset: -2px; }
.tt-row:focus { outline: 2px solid var(--prompt); outline-offset: -2px; }
.tt-caret { flex: none; width: 12px; text-align: center; color: var(--dim); }
.tt-gl { flex: none; width: 12px; text-align: center; font-weight: 700; }
.tt-gl.pass { color: var(--ok); } .tt-gl.fail { color: var(--bad); } .tt-gl.dim { color: var(--dim); } .tt-gl.run { color: var(--run); }
.tt-nm { flex: none; color: var(--fg); }
.t-stage .tt-nm { font-weight: 700; letter-spacing: 0.02em; }
.t-stage .tt-dt, .t-inst .tt-nm, .t-more .tt-nm, .t-defn .tt-nm, .t-more .tt-dt, .t-via .tt-dt, .t-note .tt-dt { color: var(--dim); }
.t-via .tt-dt { font-size: 12px; font-style: italic; }
.tt-dt { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.tt-dt.dim { color: var(--dim); }
.tt-dec { flex: none; margin-left: auto; padding-left: 12px; }
.tt-dec.flag { font-weight: 700; color: var(--fg); } .tt-dec.info { color: var(--prompt); }
.tt-dec.ok, .tt-dec.ignore, .tt-dec.none { color: var(--dim); }
.tt-prompt { display: flex; justify-content: space-between; gap: 12px; padding: 10px 12px 4px; color: var(--prompt); }
.tt-prompt .r { color: var(--dim); text-align: right; }
.tt-result { display: flex; gap: 12px; padding: 6px 12px 4px; margin-top: 4px; border-top: 1px solid var(--bd); }
.tt-result .lb { color: var(--prompt); font-weight: 700; }
.tt-foot { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; padding: 8px 12px; border-top: 1px solid var(--bd); color: var(--dim); }
.tt-btn { font: inherit; color: var(--dim); background: transparent; border: 0; padding: 2px 4px; border-radius: 4px; cursor: pointer; }
.tt-btn:hover:not(:disabled) { color: var(--fg); background: var(--cur); }
.tt-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.tt-btn:focus-visible { outline: 2px solid var(--prompt); outline-offset: 1px; }
.tt-status { flex: 1 1 220px; min-width: 0; color: var(--fg); }
.tt-status.ok { color: var(--ok); } .tt-status.bad { color: var(--bad); } .tt-status.run { color: var(--run); }
.tt-status a { color: var(--prompt); text-decoration: underline; }
.tt-cnt { margin-left: auto; white-space: nowrap; }
.tt-hints { padding: 0 12px 8px; color: var(--dim); font-size: 12px; }
.tt-sk { height: 12px; margin: 10px 12px; border-radius: 4px; background: var(--bd); animation: tt-pulse 1.2s ease-in-out infinite; }
@keyframes tt-pulse { 0%, 100% { opacity: 0.4; } 50% { opacity: 0.8; } }
@media (prefers-reduced-motion: reduce) { .tt-sk { animation: none; opacity: 0.6; } }
/* Phone: 40 px lines, 44 px footer buttons, key hints hidden. */
@media (max-width: 639px) {
  /* Narrow: nesting steps are smaller, names size to their text, and the decision wraps under the detail so the detail
     keeps its width (long lines wrap instead of stacking one character per line). */
  .tt { --tt-indent: 12px; }
  .tt-row { min-height: 40px; align-items: center; flex-wrap: wrap; row-gap: 0; }
  .tt-nm { min-width: 0 !important; }
  .tt-dt { flex: 1 1 8ch; }
  .tt-dec { flex: 1 0 100%; margin-left: 0; padding-left: 44px; text-align: left; }
  .tt-btn { min-height: 44px; padding: 0 10px; }
  .tt-hints { display: none; }
}
</style>
