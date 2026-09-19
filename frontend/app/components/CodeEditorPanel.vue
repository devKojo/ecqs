<script setup lang="ts">
import hljs from "highlight.js/lib/core";
import javascript from "highlight.js/lib/languages/javascript";
import typescript from "highlight.js/lib/languages/typescript";
import python from "highlight.js/lib/languages/python";
import xml from "highlight.js/lib/languages/xml";
import css from "highlight.js/lib/languages/css";
import java from "highlight.js/lib/languages/java";
import ruby from "highlight.js/lib/languages/ruby";
import go from "highlight.js/lib/languages/go";
import rust from "highlight.js/lib/languages/rust";
import shell from "highlight.js/lib/languages/shell";
import json from "highlight.js/lib/languages/json";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import php from "highlight.js/lib/languages/php";
import "highlight.js/styles/vs2015.css";

hljs.registerLanguage("javascript", javascript);
hljs.registerLanguage("typescript", typescript);
hljs.registerLanguage("python", python);
hljs.registerLanguage("xml", xml);
hljs.registerLanguage("css", css);
hljs.registerLanguage("java", java);
hljs.registerLanguage("ruby", ruby);
hljs.registerLanguage("go", go);
hljs.registerLanguage("rust", rust);
hljs.registerLanguage("shell", shell);
hljs.registerLanguage("json", json);
hljs.registerLanguage("cpp", cpp);
hljs.registerLanguage("csharp", csharp);
hljs.registerLanguage("php", php);

const props = defineProps<{
  label: string;
  code: string;
  filename: string;
}>();

const emit = defineEmits<{
  "update:code": [string];
  "update:filename": [string];
  languageDetected: [string];
}>();

const textareaRef = ref<HTMLTextAreaElement | null>(null);
const preRef = ref<HTMLElement | null>(null);

const EXTENSION_LANGUAGE_MAP: Record<string, string> = {
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  py: "python",
  html: "xml",
  htm: "xml",
  xml: "xml",
  css: "css",
  java: "java",
  rb: "ruby",
  go: "go",
  rs: "rust",
  sh: "shell",
  bash: "shell",
  json: "json",
  cpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  h: "cpp",
  hpp: "cpp",
  cs: "csharp",
  php: "php",
};

// Content-based detection (hljs.highlightAuto) is unreliable for short or idiom-light
// snippets - e.g. a .ts file with only type annotations and no interfaces/generics/enums
// scores higher as plain JavaScript, which then fails to parse server-side. When the
// filename carries a recognized extension, trust it over content sniffing.
const detectedLanguage = computed(() => {
  const ext = props.filename.split(".").pop()?.toLowerCase();
  if (ext && EXTENSION_LANGUAGE_MAP[ext]) return EXTENSION_LANGUAGE_MAP[ext];
  if (!props.code.trim()) return null;
  const result = hljs.highlightAuto(props.code, [
    "javascript",
    "typescript",
    "python",
    "xml",
    "css",
    "java",
    "ruby",
    "go",
    "rust",
    "shell",
    "json",
    "cpp",
    "csharp",
    "php",
  ]);
  return result.language ?? null;
});

watch(detectedLanguage, (lang) => {
  if (lang) emit("languageDetected", lang);
});

const highlightedHtml = computed(() => {
  if (!props.code) return "";
  const lang = detectedLanguage.value;
  try {
    return lang ? hljs.highlight(props.code, { language: lang }).value : hljs.highlightAuto(props.code).value;
  } catch {
    return props.code;
  }
});

const lineCount = computed(() => Math.max(1, props.code.split("\n").length));

function onScroll() {
  if (!textareaRef.value || !preRef.value) return;
  preRef.value.scrollTop = textareaRef.value.scrollTop;
  preRef.value.scrollLeft = textareaRef.value.scrollLeft;
}
</script>

<template>
  <div class="flex-1 flex flex-col rounded-lg border border-outline-variant overflow-hidden bg-[#1e1e1e] min-w-0">
    <div class="flex items-center justify-between px-4 py-2 bg-neutral-900 border-b border-neutral-800">
      <div class="flex items-center gap-3 min-w-0">
        <span v-if="detectedLanguage" class="text-on-primary-container bg-primary-container/20 px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-tight shrink-0">
          {{ detectedLanguage }}
        </span>
        <input
          :value="filename"
          class="font-code-sm text-code-sm text-neutral-300 bg-transparent border-none outline-none focus:underline min-w-0"
          @input="emit('update:filename', ($event.target as HTMLInputElement).value)"
        >
      </div>
      <span class="text-neutral-500 font-label-caps text-[10px] shrink-0">{{ label }}</span>
    </div>
    <div class="flex-1 overflow-hidden flex" style="min-height: 320px">
      <div class="w-12 shrink-0 bg-neutral-900 text-neutral-600 text-right pr-3 pt-4 select-none border-r border-neutral-800 font-code-md text-code-md leading-[1.5] overflow-hidden">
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
