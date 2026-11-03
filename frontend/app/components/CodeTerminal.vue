<script setup lang="ts">
import { highlightCode } from "~/utils/detect-language";

// The same "copiable terminal" chrome ErrorTerminal uses (dark box, labeled
// header, copy button), applied to a code snippet instead of an error
// message - every Before/After panel in the app (Workspace compare drawer,
// its full-screen expand, RefactorSuggestionCard's diff view, and a saved
// workspace run's refactor result) renders through this one component
// instead of each having its own plain, uncopiable <pre>.
const props = defineProps<{
  code: string;
  label: string;
  labelClass?: string;
  language?: string | null;
  maxHeightClass?: string;
}>();

const { copied, copy } = useClipboardCopy();
function copyCode() {
  copy(props.code);
}

const highlightedHtml = computed(() => highlightCode(props.code, props.language ?? null));
</script>

<template>
  <div class="relative rounded-lg bg-[#1e1e1e] border border-outline-variant overflow-hidden">
    <div class="flex items-center justify-between px-3 py-1.5 bg-neutral-900 border-b border-neutral-800">
      <span class="font-code-sm text-code-sm uppercase tracking-wider" :class="labelClass ?? 'text-neutral-500'">{{ label }}</span>
      <button
        class="p-1 rounded hover:bg-neutral-800 transition-colors flex items-center gap-1 text-neutral-400"
        :title="copied ? 'Copied!' : `Copy ${label.toLowerCase()}`"
        @click="copyCode"
      >
        <span class="material-symbols-outlined text-[14px]" :class="copied ? 'text-primary' : ''">{{ copied ? "check" : "content_copy" }}</span>
      </button>
    </div>
    <!-- eslint-disable vue/no-v-html -- highlightCode() always returns HTML-escaped markup (see detect-language.ts), so pasted code can't inject markup here -->
    <pre
      v-if="highlightedHtml"
      class="code-hljs p-3 font-code-sm text-code-sm text-neutral-200 overflow-auto whitespace-pre"
      :class="maxHeightClass ?? 'max-h-72'"
    ><code class="hljs !bg-transparent !p-0" v-html="highlightedHtml" /></pre>
    <!-- eslint-enable vue/no-v-html -->
    <pre v-else class="p-3 font-code-sm text-code-sm text-neutral-200 overflow-auto whitespace-pre" :class="maxHeightClass ?? 'max-h-72'">{{ code }}</pre>
  </div>
</template>

<style scoped>
/* This terminal is always dark (#1e1e1e), unlike CodeEditorPanel's
   theme-following editor surface, so its token colors are a fixed palette
   here rather than the app's light/dark CSS variables - those can resolve
   to colors picked for a light background and lose contrast against a
   permanently dark one. */
.code-hljs :deep(.hljs-comment),
.code-hljs :deep(.hljs-quote) {
  color: #8b949e;
  font-style: italic;
}
.code-hljs :deep(.hljs-keyword),
.code-hljs :deep(.hljs-selector-tag),
.code-hljs :deep(.hljs-literal),
.code-hljs :deep(.hljs-type),
.code-hljs :deep(.hljs-meta) {
  color: #c586c0;
}
.code-hljs :deep(.hljs-string),
.code-hljs :deep(.hljs-doctag),
.code-hljs :deep(.hljs-template-string),
.code-hljs :deep(.hljs-meta-string),
.code-hljs :deep(.hljs-regexp) {
  color: #ce9178;
}
.code-hljs :deep(.hljs-number),
.code-hljs :deep(.hljs-symbol),
.code-hljs :deep(.hljs-bullet) {
  color: #b5cea8;
}
.code-hljs :deep(.hljs-title),
.code-hljs :deep(.hljs-section),
.code-hljs :deep(.hljs-selector-id) {
  color: #dcdcaa;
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
  color: #4ec9b0;
}
.code-hljs :deep(.hljs-variable),
.code-hljs :deep(.hljs-template-variable),
.code-hljs :deep(.hljs-params),
.code-hljs :deep(.hljs-property) {
  color: #d4d4d4;
}
.code-hljs :deep(.hljs-punctuation),
.code-hljs :deep(.hljs-operator),
.code-hljs :deep(.hljs-subst) {
  color: #9cdcfe;
}
</style>
