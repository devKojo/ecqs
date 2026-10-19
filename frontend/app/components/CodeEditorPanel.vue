<script setup lang="ts">
import { Annotation, Compartment, EditorState, Transaction } from "@codemirror/state";
import {
  EditorView,
  crosshairCursor,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  placeholder,
  rectangularSelection,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, foldGutter, foldKeymap, indentOnInput, indentUnit, syntaxHighlighting } from "@codemirror/language";
import { autocompletion, closeBrackets, closeBracketsKeymap, completeAnyWord, completionKeymap } from "@codemirror/autocomplete";
import { highlightSelectionMatches, search, searchKeymap } from "@codemirror/search";
import { lintGutter, lintKeymap } from "@codemirror/lint";
import { detectLanguage } from "~/utils/detect-language";
import { editorHighlightStyle, editorTheme } from "~/utils/editor/theme";
import { loadLanguage } from "~/utils/editor/languages";
import {
  clearPasteFlash,
  conflictHighlight,
  findingsToDiagnostics,
  pasteFlashField,
  setDiagnostics,
  summarizePaste,
  type EditorFinding,
  type PasteSummary,
} from "~/utils/editor/decorations";

// A real code editor (CodeMirror 6) in place of the old textarea-over-highlighted-<pre>
// overlay: proper caret/selection handling, bracket matching and auto-closing,
// auto-indent, multi-cursor, find/replace, folding, autocomplete, comment toggling,
// line moving/duplicating, a status bar, and static-analysis findings shown inline.
// The props/events are unchanged from the old panel, so the workspace page is
// unaware of the swap.
const props = defineProps<{
  label: string;
  code: string;
  filename: string;
  // Set once the user picks a language from the badge dropdown instead of
  // trusting auto-detection - lets a wrong guess (or a case the heuristics
  // genuinely can't distinguish, like a bare C snippet vs C++) be corrected
  // for accurate parsing. `null`/undefined defers to auto-detection.
  manualLanguage?: string | null;
  languageOptions?: { key: string; label: string }[];
  // Height of the editing area in px; the page owns it so both editors stay aligned while resizing.
  height?: number;
  // Findings from the latest static analysis, drawn as squiggles/gutter markers.
  findings?: EditorFinding[];
  // Server-side cap on source length; the footer turns red once the code is over it.
  maxChars?: number;
}>();

const { copied, copy } = useClipboardCopy();

const emit = defineEmits<{
  "update:code": [string];
  "update:filename": [string];
  "update:manualLanguage": [string | null];
  // null when nothing can be detected (e.g. the code was cleared), so the
  // parent never keeps analysing against a stale language from earlier code.
  languageDetected: [string | null];
  pasted: [PasteSummary];
}>();

// ---- language detection -------------------------------------------------------
// hljs auto-detection scans every candidate grammar, so running it on each
// keystroke of a large file would stall typing. It looks at the first few KB
// only, is debounced while typing, and runs immediately for pastes and external
// changes (upload, restoring a history run), where the answer is wanted now.
const DETECT_SAMPLE_CHARS = 8000;
const DETECT_DEBOUNCE_MS = 350;
// While nothing has been detected yet (a fresh editor), small documents are cheap
// to scan, so detect almost immediately: the language supplies the auto-indent
// rules, and the first Enter after `function f() {` shouldn't have to wait for it.
const DETECT_FAST_MS = 60;
const DETECT_FAST_MAX_CHARS = 2000;
const detectedLanguage = ref<string | null>(null);
let detectTimer: ReturnType<typeof setTimeout> | null = null;

function runDetection() {
  if (detectTimer) clearTimeout(detectTimer);
  detectTimer = null;
  detectedLanguage.value = detectLanguage(props.filename, props.code.slice(0, DETECT_SAMPLE_CHARS));
}

function scheduleDetection() {
  if (detectTimer) clearTimeout(detectTimer);
  const fast = !detectedLanguage.value && props.code.length < DETECT_FAST_MAX_CHARS;
  detectTimer = setTimeout(runDetection, fast ? DETECT_FAST_MS : DETECT_DEBOUNCE_MS);
}

const effectiveLanguage = computed(() => props.manualLanguage ?? detectedLanguage.value);
watch(effectiveLanguage, (lang) => emit("languageDetected", lang), { immediate: true });

// "" is the "Auto-detect" choice; picking it clears the manual override.
const languageChoice = computed<string>({
  get: () => props.manualLanguage ?? "",
  set: (value) => emit("update:manualLanguage", value === "" ? null : value),
});

const languageMenu = computed(() => [
  { value: "", label: detectedLanguage.value ? `Auto-detect (${detectedLanguage.value})` : "Auto-detect" },
  ...(props.languageOptions ?? []).map((opt) => ({ value: opt.key, label: opt.label })),
]);

// ---- editor -------------------------------------------------------------------
const host = ref<HTMLElement | null>(null);
const view = shallowRef<EditorView | null>(null);
const External = Annotation.define<boolean>();
const languageSlot = new Compartment();
const wrapSlot = new Compartment();
let lastEmitted = props.code;

const wordWrap = ref(false);
const status = reactive({ line: 1, col: 1, selected: 0, cursors: 1, lines: 1, chars: 0, focused: false });

function refreshStatus(v: EditorView) {
  const { state } = v;
  const head = state.selection.main.head;
  const line = state.doc.lineAt(head);
  status.line = line.number;
  status.col = head - line.from + 1;
  status.cursors = state.selection.ranges.length;
  status.selected = state.selection.ranges.reduce((sum, r) => sum + (r.to - r.from), 0);
  status.lines = state.doc.lines;
  status.chars = state.doc.length;
  status.focused = v.hasFocus;
}

function toggleWrap() {
  wordWrap.value = !wordWrap.value;
  view.value?.dispatch({ effects: wrapSlot.reconfigure(wordWrap.value ? EditorView.lineWrapping : []) });
  return true;
}

// ---- paste indicator ----------------------------------------------------------
// When the focused editor receives a paste: the pasted text flashes in place, the
// panel lights up, and a chip reports what arrived and the language detected for it.
const PASTE_FLASH_MS = 1600;
const PASTE_CHIP_MS = 5000;
const pasteInfo = ref<PasteSummary | null>(null);
const pasteActive = ref(false);
let pasteFlashTimer: ReturnType<typeof setTimeout> | null = null;
let pasteChipTimer: ReturnType<typeof setTimeout> | null = null;

function onPaste(summary: PasteSummary) {
  pasteInfo.value = summary;
  pasteActive.value = true;
  emit("pasted", summary);

  if (pasteFlashTimer) clearTimeout(pasteFlashTimer);
  if (pasteChipTimer) clearTimeout(pasteChipTimer);
  pasteFlashTimer = setTimeout(() => {
    pasteActive.value = false;
    view.value?.dispatch({ effects: clearPasteFlash.of(null) });
  }, PASTE_FLASH_MS);
  pasteChipTimer = setTimeout(() => (pasteInfo.value = null), PASTE_CHIP_MS);
}

function buildExtensions() {
  return [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    foldGutter(),
    lintGutter(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    EditorView.clickAddsSelectionRange.of((event) => event.altKey || event.metaKey),
    indentOnInput(),
    indentUnit.of("  "),
    EditorState.tabSize.of(2),
    syntaxHighlighting(editorHighlightStyle),
    bracketMatching(),
    closeBrackets(),
    autocompletion({ activateOnTyping: true }),
    EditorState.languageData.of(() => [{ autocomplete: completeAnyWord }]),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    search({ top: true }),
    placeholder("Paste or type code here..."),
    keymap.of([
      { key: "Alt-z", run: toggleWrap },
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...foldKeymap,
      ...completionKeymap,
      ...lintKeymap,
      indentWithTab,
    ]),
    editorTheme,
    wrapSlot.of([]),
    languageSlot.of([]),
    conflictHighlight,
    pasteFlashField,
    EditorView.contentAttributes.of({ "aria-label": `${props.label} code editor`, spellcheck: "false", autocorrect: "off", autocapitalize: "off" }),
    EditorView.updateListener.of((update) => {
      const userEdit = update.docChanged && update.transactions.some((tr) => !tr.annotation(External));
      if (userEdit) {
        lastEmitted = update.state.doc.toString();
        emit("update:code", lastEmitted);
        scheduleDetection();
      }

      const paste = update.transactions.find((tr) => tr.isUserEvent("input.paste"));
      if (paste) {
        const summary = summarizePaste(paste, update.state.doc);
        if (summary) {
          onPaste(summary);
          // The prop updates on the next tick; detect right after it lands so the badge reflects the pasted code immediately.
          nextTick(runDetection);
        }
      }

      if (update.docChanged || update.selectionSet || update.focusChanged) refreshStatus(update.view);
    }),
  ];
}

function applyLanguage() {
  const wanted = effectiveLanguage.value;
  loadLanguage(wanted).then((extension) => {
    // A later change may have superseded this load while the grammar was fetched.
    if (wanted !== effectiveLanguage.value) return;
    view.value?.dispatch({ effects: languageSlot.reconfigure(extension) });
  });
}

function applyFindings() {
  const v = view.value;
  if (!v) return;
  v.dispatch(setDiagnostics(v.state, findingsToDiagnostics(v.state.doc, props.findings ?? [])));
}

onMounted(() => {
  const v = new EditorView({ parent: host.value!, state: EditorState.create({ doc: props.code, extensions: buildExtensions() }) });
  view.value = v;
  refreshStatus(v);
  runDetection();
  applyLanguage();
  applyFindings();
});

onBeforeUnmount(() => {
  [detectTimer, pasteFlashTimer, pasteChipTimer].forEach((t) => t && clearTimeout(t));
  view.value?.destroy();
  view.value = null;
});

// Code changed from outside (upload, history restore, conflict resolution, undo):
// push it into the editor without echoing it back, and without adding it to the
// editor's own undo history (the page keeps its own for those operations).
watch(
  () => props.code,
  (code) => {
    const v = view.value;
    if (!v || code === lastEmitted || code === v.state.doc.toString()) {
      scheduleDetection();
      return;
    }
    lastEmitted = code;
    v.dispatch({
      changes: { from: 0, to: v.state.doc.length, insert: code },
      annotations: [External.of(true), Transaction.addToHistory.of(false)],
    });
    runDetection();
  }
);

watch(() => props.filename, runDetection);
watch(effectiveLanguage, applyLanguage);
watch(() => props.findings, applyFindings);

// ---- shortcuts help ------------------------------------------------------------
const showShortcuts = ref(false);
const isMac = import.meta.client && /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? "⌘" : "Ctrl";
const SHORTCUTS: [string, string][] = [
  ["Find / replace", `${mod}+F`],
  ["Select next occurrence", `${mod}+D`],
  ["Add another cursor", isMac ? "⌘+Click" : "Alt+Click"],
  ["Column (rectangular) selection", "Alt+Drag"],
  ["Move line up / down", "Alt+↑ / Alt+↓"],
  ["Duplicate line", "Shift+Alt+↑ / ↓"],
  ["Delete line", `${mod}+Shift+K`],
  ["Toggle line comment", `${mod}+/`],
  ["Indent / outdent", "Tab / Shift+Tab"],
  ["Autocomplete", "Ctrl+Space"],
  ["Fold / unfold block", "Ctrl+Shift+[ / ]"],
  ["Go to line", `${mod}+Alt+G`],
  ["Toggle word wrap", "Alt+Z"],
  ["Undo / redo", `${mod}+Z / ${mod}+Shift+Z`],
];
</script>

<template>
  <div
    class="flex-1 flex flex-col rounded-lg border overflow-hidden bg-surface-container-lowest min-w-0 transition-[border-color,box-shadow] duration-300"
    :class="[
      pasteActive ? 'border-primary ring-2 ring-primary/40 shadow-[0_0_0_4px_rgb(var(--color-primary)/0.12)]' : status.focused ? 'border-primary/60' : 'border-outline-variant',
    ]"
  >
    <div class="flex items-center justify-between gap-3 px-4 py-2 bg-surface-container-low border-b border-outline-variant">
      <div class="flex items-center gap-3 min-w-0">
        <AppSelect
          v-if="effectiveLanguage || languageOptions?.length"
          v-model="languageChoice"
          :options="languageMenu"
          aria-label="Language"
          :min-menu-width="220"
          :button-class="`rounded px-2 py-0.5 text-[10px] font-bold uppercase tracking-tight shrink-0 ${manualLanguage ? 'bg-primary text-on-primary' : 'bg-surface-container-high text-on-surface'}`"
        >
          <template #trigger="{ option }">
            <span class="truncate" :title="manualLanguage ? 'Manually set - pick Auto-detect to reset' : 'Auto-detected - pick a language if this is wrong'">
              {{ manualLanguage ? (option?.label ?? manualLanguage) : `AUTO${detectedLanguage ? ` (${detectedLanguage})` : ""}` }}
            </span>
          </template>
        </AppSelect>
        <input
          :value="filename"
          aria-label="Filename"
          class="font-code-sm text-code-sm text-on-surface bg-transparent border-none outline-none focus:underline min-w-0"
          @input="emit('update:filename', ($event.target as HTMLInputElement).value)"
        >
      </div>

      <div class="flex items-center gap-2 shrink-0">
        <Transition
          enter-active-class="transition duration-200 ease-out"
          enter-from-class="opacity-0 scale-90"
          leave-active-class="transition duration-200 ease-in"
          leave-to-class="opacity-0"
        >
          <span
            v-if="pasteInfo"
            role="status"
            class="paste-chip flex items-center gap-1.5 rounded-full bg-primary px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-on-primary"
          >
            <span class="material-symbols-outlined text-[13px]">content_paste</span>
            Pasted · {{ pasteInfo.lines }} {{ pasteInfo.lines === 1 ? "line" : "lines" }}
            <template v-if="effectiveLanguage">· {{ effectiveLanguage }}</template>
          </span>
        </Transition>
        <span class="text-on-surface-variant font-label-caps text-[10px]">{{ label }}</span>
      </div>
    </div>

    <div ref="host" class="cm-host min-h-0 overflow-hidden" :style="{ height: `${height ?? 420}px` }" />

    <div class="flex items-center justify-between gap-3 border-t border-outline-variant bg-surface-container-low px-3 py-1 text-[11px] text-on-surface-variant select-none">
      <div class="flex items-center gap-3 min-w-0">
        <span>Ln {{ status.line }}, Col {{ status.col }}</span>
        <span v-if="status.selected > 0">{{ status.selected }} selected</span>
        <span v-if="status.cursors > 1" class="text-primary font-medium">{{ status.cursors }} cursors</span>
      </div>
      <div class="flex items-center gap-3 shrink-0">
        <span
          :class="maxChars && status.chars > maxChars ? 'text-error font-bold' : ''"
          :title="maxChars && status.chars > maxChars ? `Over the ${maxChars.toLocaleString()}-character limit by ${(status.chars - maxChars).toLocaleString()}` : undefined"
          :role="maxChars && status.chars > maxChars ? 'alert' : undefined"
        >
          {{ status.lines }} {{ status.lines === 1 ? "line" : "lines" }} · {{ status.chars.toLocaleString() }}<template v-if="maxChars"> / {{ maxChars.toLocaleString() }}</template> chars<template v-if="maxChars && status.chars > maxChars"> · too long</template>
        </span>
        <span class="hidden sm:inline">Spaces: 2</span>
        <button
          type="button"
          class="flex items-center gap-1 hover:text-on-surface hover:underline disabled:opacity-40 disabled:no-underline"
          :disabled="!code"
          :title="code ? `Copy all of ${label} to the clipboard` : 'Nothing to copy yet'"
          @click="copy(code)"
        >
          <span class="material-symbols-outlined text-[14px]" :class="copied ? 'text-primary' : ''">{{ copied ? "check" : "content_copy" }}</span>
          {{ copied ? "Copied" : "Copy" }}
        </button>
        <button type="button" class="hover:text-on-surface hover:underline" :aria-pressed="wordWrap" title="Toggle word wrap (Alt+Z)" @click="toggleWrap">
          Wrap: {{ wordWrap ? "on" : "off" }}
        </button>
        <button type="button" class="flex items-center gap-1 hover:text-on-surface hover:underline" @click="showShortcuts = true">
          <span class="material-symbols-outlined text-[14px]">keyboard</span>
          Shortcuts
        </button>
      </div>
    </div>

    <AppModal v-model="showShortcuts" title="Editor shortcuts" size="md" body-class="px-5 py-3">
      <dl class="divide-y divide-outline-variant">
        <div v-for="[action, keys] in SHORTCUTS" :key="action" class="flex items-center justify-between gap-6 py-2 text-body-sm">
          <dt class="text-on-surface">{{ action }}</dt>
          <dd class="font-code-sm text-code-sm rounded bg-surface-container-high px-2 py-0.5 text-on-surface-variant">{{ keys }}</dd>
        </div>
      </dl>
    </AppModal>
  </div>
</template>

<style>
/* Per-theme syntax accents the CodeMirror highlight style reads (see
   utils/editor/theme.ts). Unscoped on purpose: the editor's DOM is created by
   CodeMirror, outside this component's scoped-style boundary. */
:root {
  --cm-number: 14 116 144;
  --cm-function: 109 40 217;
  --cm-type: 15 118 110;
}
.dark {
  --cm-number: 103 232 249;
  --cm-function: 196 181 253;
  --cm-type: 94 234 212;
}

.cm-paste-flash {
  border-radius: 2px;
  animation: cm-paste-fade 1.6s ease-out forwards;
}
@keyframes cm-paste-fade {
  from {
    background-color: rgb(var(--color-primary) / 0.45);
  }
  to {
    background-color: rgb(var(--color-primary) / 0);
  }
}

.paste-chip {
  animation: paste-chip-pulse 1.2s ease-out 1;
}
@keyframes paste-chip-pulse {
  0% {
    box-shadow: 0 0 0 0 rgb(var(--color-primary) / 0.6);
  }
  100% {
    box-shadow: 0 0 0 10px rgb(var(--color-primary) / 0);
  }
}
</style>
