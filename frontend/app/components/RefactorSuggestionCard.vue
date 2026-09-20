<script setup lang="ts">
import { detectLanguage, highlightCode } from "~/utils/detect-language";

const props = defineProps<{
  file: string;
  concern?: string;
  explanation: string;
  before: string;
  after: string;
}>();

const applied = ref(false);
const markerOpen = ref(false);
const diffOpen = ref(false);

const displayedCode = computed(() => (applied.value ? props.after : props.before));
const language = computed(() => detectLanguage(props.file, displayedCode.value));
const highlightedHtml = computed(() => highlightCode(displayedCode.value, language.value));

function apply() {
  applied.value = true;
  markerOpen.value = false;
}
</script>

<template>
  <div class="bg-surface-container-lowest border border-outline-variant rounded-xl overflow-hidden">
    <div class="px-6 py-4 border-b border-outline-variant bg-surface-container-low flex items-start justify-between gap-4">
      <div>
        <h3 class="font-headline-md text-headline-md text-on-surface">{{ file }}</h3>
        <p v-if="concern" class="text-body-sm text-on-surface-variant mt-1 italic">Concern: {{ concern }}</p>
        <p class="text-body-sm text-on-surface mt-2">{{ explanation }}</p>
      </div>
      <span
        v-if="applied"
        class="shrink-0 bg-primary text-on-primary text-label-caps font-label-caps px-3 py-1 rounded-full uppercase tracking-wider flex items-center gap-1"
      >
        <span class="material-symbols-outlined text-[14px]" style="font-variation-settings: 'FILL' 1">auto_awesome</span>
        AI Optimized
      </span>
    </div>

    <div class="relative p-4">
      <span
        v-if="!applied"
        class="text-label-caps font-label-caps text-error uppercase tracking-wider block mb-2"
      >Suggested Fix Available</span>
      <span v-else class="text-label-caps font-label-caps text-primary uppercase tracking-wider block mb-2">Applied</span>

      <div class="relative rounded-lg border" :class="applied ? 'border-primary/50' : 'border-error/50'">
        <button
          class="absolute -top-3 -right-3 w-8 h-8 rounded-full flex items-center justify-center shadow-lg transition-transform hover:scale-110"
          :class="applied ? 'bg-primary text-on-primary' : 'bg-error text-on-error'"
          :title="applied ? 'AI Optimized' : 'View AI suggestion'"
          @click="markerOpen = !markerOpen"
        >
          <span class="material-symbols-outlined text-[18px]">{{ applied ? "check" : "auto_fix_high" }}</span>
        </button>

        <!-- eslint-disable-next-line vue/no-v-html -- hljs.highlight() HTML-escapes the source text before wrapping it in span tags -->
        <pre
          class="m-0 p-4 font-code-sm text-code-sm overflow-x-auto rounded-lg bg-[#1e1e1e] text-neutral-200"
        ><code class="hljs !bg-transparent !p-0" v-html="highlightedHtml || displayedCode" /></pre>
      </div>

      <div
        v-if="markerOpen && !applied"
        class="mt-3 bg-surface-container border border-outline-variant rounded-lg p-4 space-y-3"
      >
        <p class="text-body-sm text-on-surface-variant">{{ explanation }}</p>
        <button
          class="bg-primary text-on-primary px-4 py-2 rounded font-label-caps text-label-caps uppercase tracking-wider hover:bg-primary-container transition-all flex items-center gap-2"
          @click="apply"
        >
          <span class="material-symbols-outlined text-[18px]">check_circle</span>
          Apply Suggestion
        </button>
      </div>
    </div>

    <div class="px-4 pb-4">
      <button
        class="text-body-sm text-on-surface-variant hover:text-on-surface flex items-center gap-1"
        @click="diffOpen = !diffOpen"
      >
        <span class="material-symbols-outlined text-[16px]">{{ diffOpen ? "expand_less" : "expand_more" }}</span>
        View diff
      </button>
      <div v-if="diffOpen" class="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-outline-variant mt-3 border border-outline-variant rounded-lg overflow-hidden">
        <div class="p-4">
          <span class="text-label-caps font-label-caps text-error uppercase tracking-wider">Before</span>
          <pre class="mt-2 font-code-sm text-code-sm text-on-surface-variant bg-surface-container-low rounded p-3 overflow-x-auto">{{ before }}</pre>
        </div>
        <div class="p-4">
          <span class="text-label-caps font-label-caps text-primary uppercase tracking-wider">After</span>
          <pre class="mt-2 font-code-sm text-code-sm text-on-surface-variant bg-surface-container-low rounded p-3 overflow-x-auto">{{ after }}</pre>
        </div>
      </div>
    </div>
  </div>
</template>
