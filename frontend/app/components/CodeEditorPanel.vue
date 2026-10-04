<script setup lang="ts">
import { detectLanguage, highlightCode } from "~/utils/detect-language";
import { computeConflictLineTypes, type ConflictLineType } from "~/utils/merge-markers";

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
}>();

const emit = defineEmits<{
  "update:code": [string];
  "update:filename": [string];
  "update:manualLanguage": [string | null];
  // null when nothing can be detected (e.g. the code was cleared), so the
  // parent never keeps analysing against a stale language from earlier code.
  languageDetected: [string | null];
}>();

const textareaRef = ref<HTMLTextAreaElement | null>(null);
const preRef = ref<HTMLElement | null>(null);
const gutterRef = ref<HTMLElement | null>(null);
const highlightRef = ref<HTMLElement | null>(null);

// Per-line background for an unresolved (or just-resolved, still-visible-
// until-scrolled-past) merge-conflict block - the same "before"/"after"/
// marker classification the resolve-in-editor toolbar reads to decide which
// buttons to show, applied here as a literal line-by-line highlight instead
// of just plain-highlighted text a reader could easily miss.
const conflictLineTypes = computed(() => computeConflictLineTypes(props.code));

function conflictLineClass(type: ConflictLineType): string {
  if (type === "before") return "bg-error/10 border-l-4 border-error/70";
  if (type === "after") return "bg-tertiary/10 border-l-4 border-tertiary/70";
  if (type === "marker") return "bg-secondary/15 border-l-4 border-secondary/50";
  return "";
}

const detectedLanguage = computed(() => detectLanguage(props.filename, props.code));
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

const highlightedHtml = computed(() => highlightCode(props.code, effectiveLanguage.value) || "");

const lineCount = computed(() => Math.max(1, props.code.split("\n").length));

function onScroll() {
  if (!textareaRef.value) return;
  if (preRef.value) {
    preRef.value.scrollTop = textareaRef.value.scrollTop;
    preRef.value.scrollLeft = textareaRef.value.scrollLeft;
  }
  if (gutterRef.value) gutterRef.value.scrollTop = textareaRef.value.scrollTop;
  if (highlightRef.value) highlightRef.value.scrollTop = textareaRef.value.scrollTop;
}
</script>

<template>
  <div class="flex-1 flex flex-col rounded-lg border border-outline-variant overflow-hidden bg-surface-container-lowest min-w-0">
    <div class="flex items-center justify-between px-4 py-2 bg-surface-container-low border-b border-outline-variant">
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
          class="font-code-sm text-code-sm text-on-surface bg-transparent border-none outline-none focus:underline min-w-0"
          @input="emit('update:filename', ($event.target as HTMLInputElement).value)"
        >
      </div>
      <span class="text-on-surface-variant font-label-caps text-[10px] shrink-0">{{ label }}</span>
    </div>
    <div class="flex overflow-hidden" :style="{ height: `${height ?? 420}px` }">
      <div
        ref="gutterRef"
        class="w-12 shrink-0 bg-surface-container-low text-on-surface-variant/70 text-right pr-3 pt-4 select-none border-r border-outline-variant font-code-md text-code-md leading-[1.5] overflow-hidden"
      >
        <div v-for="n in lineCount" :key="n">{{ n }}</div>
      </div>
      <div class="relative flex-1 overflow-hidden">
        <div
          v-if="conflictLineTypes.some((t) => t !== null)"
          ref="highlightRef"
          aria-hidden="true"
          class="absolute inset-0 overflow-hidden pointer-events-none pt-4"
        >
          <div v-for="(type, n) in conflictLineTypes" :key="n" class="leading-[1.5] text-code-md font-code-md" :class="conflictLineClass(type)">&nbsp;</div>
        </div>
        <!-- eslint-disable-next-line vue/no-v-html -- hljs.highlight() HTML-escapes the source text before wrapping it in span tags, so pasted code can't inject markup here -->
        <pre
          ref="preRef"
          class="code-hljs absolute inset-0 m-0 p-4 font-code-md text-code-md leading-[1.5] text-on-surface overflow-auto pointer-events-none code-scrollbar"
        ><code class="hljs !bg-transparent !p-0" v-html="highlightedHtml || '&nbsp;'" /></pre>
        <textarea
          ref="textareaRef"
          :value="code"
          spellcheck="false"
          class="absolute inset-0 w-full h-full m-0 p-4 font-code-md text-code-md leading-[1.5] bg-transparent text-transparent caret-on-surface resize-none outline-none overflow-auto code-scrollbar"
          placeholder="Paste or type code here..."
          @input="emit('update:code', ($event.target as HTMLTextAreaElement).value)"
          @scroll="onScroll"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
/* highlight.js's prebuilt themes are fixed-palette and don't follow the
   app's light/dark toggle, so this maps the common hljs token classes onto
   the same CSS variables the rest of the app themes with - .dark flips
   every color below automatically, same as everywhere else. */
.code-hljs :deep(.hljs-comment),
.code-hljs :deep(.hljs-quote) {
  color: rgb(var(--color-on-surface-variant));
  font-style: italic;
}
.code-hljs :deep(.hljs-keyword),
.code-hljs :deep(.hljs-selector-tag),
.code-hljs :deep(.hljs-literal),
.code-hljs :deep(.hljs-type),
.code-hljs :deep(.hljs-meta) {
  color: rgb(var(--color-primary));
}
.code-hljs :deep(.hljs-string),
.code-hljs :deep(.hljs-doctag),
.code-hljs :deep(.hljs-template-string),
.code-hljs :deep(.hljs-meta-string),
.code-hljs :deep(.hljs-regexp) {
  color: rgb(var(--color-tertiary));
}
.code-hljs :deep(.hljs-number),
.code-hljs :deep(.hljs-symbol),
.code-hljs :deep(.hljs-bullet) {
  color: rgb(var(--color-secondary));
}
.code-hljs :deep(.hljs-title),
.code-hljs :deep(.hljs-section),
.code-hljs :deep(.hljs-selector-id) {
  color: rgb(var(--color-primary));
  font-weight: 600;
}
.code-hljs :deep(.hljs-built_in),
.code-hljs :deep(.hljs-tag),
.code-hljs :deep(.hljs-name),
.code-hljs :deep(.hljs-attr),
.code-hljs :deep(.hljs-attribute),
.code-hljs :deep(.hljs-selector-class),
.code-hljs :deep(.hljs-selector-attr),
.code-hljs :deep(.hljs-selector-pseudo) {
  color: rgb(var(--color-secondary));
}
.code-hljs :deep(.hljs-variable),
.code-hljs :deep(.hljs-template-variable),
.code-hljs :deep(.hljs-params) {
  color: rgb(var(--color-on-surface));
}
.code-hljs :deep(.hljs-punctuation),
.code-hljs :deep(.hljs-operator),
.code-hljs :deep(.hljs-subst) {
  color: rgb(var(--color-on-surface-variant));
}
.code-hljs :deep(.hljs-deletion) {
  color: rgb(var(--color-error));
}
.code-hljs :deep(.hljs-addition) {
  color: rgb(var(--color-tertiary));
}
.code-hljs :deep(.hljs-emphasis) {
  font-style: italic;
}
.code-hljs :deep(.hljs-strong) {
  font-weight: 700;
}

.code-scrollbar::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}
.code-scrollbar::-webkit-scrollbar-thumb {
  background-color: rgb(var(--color-outline-variant));
  border-radius: 9999px;
}
.code-scrollbar::-webkit-scrollbar-track {
  background: transparent;
}
</style>
