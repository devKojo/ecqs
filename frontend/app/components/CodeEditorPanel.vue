<script setup lang="ts">
import "highlight.js/styles/vs2015.css";
import { detectLanguage, highlightCode } from "~/utils/detect-language";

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
}>();

const emit = defineEmits<{
  "update:code": [string];
  "update:filename": [string];
  "update:manualLanguage": [string | null];
  languageDetected: [string];
}>();

const textareaRef = ref<HTMLTextAreaElement | null>(null);
const preRef = ref<HTMLElement | null>(null);
const gutterRef = ref<HTMLElement | null>(null);

const detectedLanguage = computed(() => detectLanguage(props.filename, props.code));
const effectiveLanguage = computed(() => props.manualLanguage ?? detectedLanguage.value);

watch(effectiveLanguage, (lang) => {
  if (lang) emit("languageDetected", lang);
}, { immediate: true });

function onLanguageSelect(event: Event) {
  const value = (event.target as HTMLSelectElement).value;
  emit("update:manualLanguage", value === "" ? null : value);
}

const highlightedHtml = computed(() => highlightCode(props.code, effectiveLanguage.value) || "");

const lineCount = computed(() => Math.max(1, props.code.split("\n").length));

function onScroll() {
  if (!textareaRef.value) return;
  if (preRef.value) {
    preRef.value.scrollTop = textareaRef.value.scrollTop;
    preRef.value.scrollLeft = textareaRef.value.scrollLeft;
  }
  if (gutterRef.value) gutterRef.value.scrollTop = textareaRef.value.scrollTop;
}
</script>

<template>
  <div class="flex-1 flex flex-col rounded-lg border border-outline-variant overflow-hidden bg-[#1e1e1e] min-w-0">
    <div class="flex items-center justify-between px-4 py-2 bg-neutral-900 border-b border-neutral-800">
      <div class="flex items-center gap-3 min-w-0">
        <select
          v-if="effectiveLanguage || languageOptions?.length"
          :value="manualLanguage ?? ''"
          :title="manualLanguage ? 'Manually set - click to change or reset to auto-detect' : 'Auto-detected - pick a language for more accurate parsing if this is wrong'"
          class="text-on-primary-container bg-primary-container/20 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-tight shrink-0 outline-none cursor-pointer border-none appearance-none"
          @change="onLanguageSelect"
        >
          <option value="">{{ detectedLanguage ? `AUTO (${detectedLanguage})` : "AUTO" }}</option>
          <option v-for="opt in languageOptions" :key="opt.key" :value="opt.key">{{ opt.label }}</option>
        </select>
        <input
          :value="filename"
          class="font-code-sm text-code-sm text-neutral-300 bg-transparent border-none outline-none focus:underline min-w-0"
          @input="emit('update:filename', ($event.target as HTMLInputElement).value)"
        >
      </div>
      <span class="text-neutral-500 font-label-caps text-[10px] shrink-0">{{ label }}</span>
    </div>
    <div class="flex overflow-hidden" style="height: 420px">
      <div
        ref="gutterRef"
        class="w-12 shrink-0 bg-neutral-900 text-neutral-600 text-right pr-3 pt-4 select-none border-r border-neutral-800 font-code-md text-code-md leading-[1.5] overflow-hidden"
      >
        <div v-for="n in lineCount" :key="n">{{ n }}</div>
      </div>
      <div class="relative flex-1 overflow-hidden">
        <!-- eslint-disable-next-line vue/no-v-html -- hljs.highlight() HTML-escapes the source text before wrapping it in span tags, so pasted code can't inject markup here -->
        <pre
          ref="preRef"
          class="absolute inset-0 m-0 p-4 font-code-md text-code-md leading-[1.5] overflow-auto pointer-events-none code-scrollbar"
        ><code class="hljs !bg-transparent !p-0" v-html="highlightedHtml || '&nbsp;'" /></pre>
        <textarea
          ref="textareaRef"
          :value="code"
          spellcheck="false"
          class="absolute inset-0 w-full h-full m-0 p-4 font-code-md text-code-md leading-[1.5] bg-transparent text-transparent caret-white resize-none outline-none overflow-auto code-scrollbar"
          placeholder="Paste or type code here..."
          @input="emit('update:code', ($event.target as HTMLTextAreaElement).value)"
          @scroll="onScroll"
        />
      </div>
    </div>
  </div>
</template>
