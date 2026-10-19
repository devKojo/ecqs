<script setup lang="ts">
import type { RefactorSuggestion } from "~/types/workspace";

// Pages through every refactor suggestion from one AI pass, one issue at a
// time (previous/next, dots, or the arrow keys), so the whole set is reviewed
// in a single place instead of regenerating one suggestion per click.
// Anything with an issue/title can be paged; the default slide shows the
// suggestion's issue, explanation and Before/After, and the `slide` slot
// replaces that body (e.g. with RefactorSuggestionCard).
const props = withDefaults(
  defineProps<{
    suggestions: RefactorSuggestion[];
    // "stacked": Before above After (narrow drawer). "split": side by side.
    layout?: "stacked" | "split";
    maxHeightClass?: string;
  }>(),
  { layout: "stacked", maxHeightClass: "max-h-72" }
);

const index = defineModel<number>("index", { default: 0 });

const count = computed(() => props.suggestions.length);
const current = computed(() => props.suggestions[index.value] ?? null);

// A new result (or one with fewer entries) must never leave the slider
// pointing past the end.
watch(
  count,
  (n) => {
    if (index.value > n - 1) index.value = Math.max(0, n - 1);
  },
  { immediate: true }
);

function go(delta: number) {
  if (!count.value) return;
  index.value = (index.value + delta + count.value) % count.value;
}

const SEVERITY_CLASSES: Record<string, string> = {
  HIGH: "bg-error/15 text-error border-error/40",
  MEDIUM: "bg-tertiary/15 text-tertiary border-tertiary/40",
  LOW: "bg-surface-container-high text-on-surface-variant border-outline-variant",
};
</script>

<template>
  <div v-if="!count" class="p-4 text-body-sm text-on-surface-variant">No issues were found in this source — nothing to refactor.</div>

  <div
    v-else
    class="flex flex-col focus:outline-none"
    tabindex="0"
    role="group"
    aria-roledescription="carousel"
    :aria-label="`Refactor suggestions, ${index + 1} of ${count}`"
    @keydown.left.prevent="go(-1)"
    @keydown.right.prevent="go(1)"
  >
    <div data-pdf-hide class="flex items-center justify-between gap-3 px-4 py-2 border-b border-outline-variant bg-surface-container-low">
      <button
        class="p-1.5 rounded border border-outline-variant text-on-surface-variant hover:bg-surface-container-high disabled:opacity-40 transition-colors flex items-center"
        :disabled="count < 2"
        title="Previous issue"
        aria-label="Previous issue"
        @click="go(-1)"
      >
        <span class="material-symbols-outlined text-[18px]">chevron_left</span>
      </button>

      <div class="flex flex-col items-center gap-1 min-w-0">
        <span class="text-label-caps font-label-caps text-on-surface-variant uppercase">Issue {{ index + 1 }} of {{ count }}</span>
        <div class="flex items-center gap-1.5">
          <button
            v-for="(_s, i) in suggestions"
            :key="i"
            class="h-2 rounded-full transition-all"
            :class="i === index ? 'w-5 bg-primary' : 'w-2 bg-outline-variant hover:bg-outline'"
            :aria-label="`Go to issue ${i + 1}`"
            :aria-current="i === index"
            @click="index = i"
          />
        </div>
      </div>

      <button
        class="p-1.5 rounded border border-outline-variant text-on-surface-variant hover:bg-surface-container-high disabled:opacity-40 transition-colors flex items-center"
        :disabled="count < 2"
        title="Next issue"
        aria-label="Next issue"
        @click="go(1)"
      >
        <span class="material-symbols-outlined text-[18px]">chevron_right</span>
      </button>
    </div>

    <slot v-if="current" name="slide" :suggestion="current" :index="index">
      <div class="px-4 py-3 border-b border-outline-variant">
        <div class="flex items-start gap-2">
          <h3 class="font-headline-md text-headline-md text-on-surface flex-1">{{ current.issue }}</h3>
          <span
            v-if="current.severity"
            class="shrink-0 mt-1 px-2 py-0.5 rounded border text-[10px] font-bold uppercase tracking-wide"
            :class="SEVERITY_CLASSES[current.severity]"
          >
            {{ current.severity }}
          </span>
        </div>
        <p class="text-body-sm text-on-surface-variant mt-1">{{ current.explanation }}</p>
      </div>
      <div
        :class="layout === 'split' ? 'grid grid-cols-1 md:grid-cols-2 gap-4 p-4' : 'flex flex-col divide-y divide-outline-variant'"
      >
        <div :class="layout === 'split' ? 'min-w-0' : 'p-3 min-w-0'">
          <CodeTerminal :code="current.before" label="Before" label-class="text-error" :max-height-class="maxHeightClass" />
        </div>
        <div :class="layout === 'split' ? 'min-w-0' : 'p-3 min-w-0'">
          <CodeTerminal :code="current.after" label="After" label-class="text-primary" :max-height-class="maxHeightClass" />
        </div>
      </div>
    </slot>
  </div>
</template>
