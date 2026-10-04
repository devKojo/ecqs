<script setup lang="ts">
import type { SelectOption } from "~/types/ui";

// Shown after a ZIP with more than two source files is uploaded: pick which file
// goes into each editor. Only the listing was read from S3 so far; the chosen
// files' text is fetched when the user confirms.
const props = defineProps<{
  fileName: string;
  files: { path: string; size: number }[];
  skipped: { path: string; reason: string }[];
  truncated: boolean;
  loading?: boolean;
}>();

const open = defineModel<boolean>({ default: false });
const emit = defineEmits<{ confirm: [choice: { A: string | null; B: string | null }] }>();

const NONE = "";
const pickA = ref<string>(NONE);
const pickB = ref<string>(NONE);

// Start with the first two files so the common case is a single click.
watch(
  () => [open.value, props.files] as const,
  ([isOpen]) => {
    if (!isOpen) return;
    pickA.value = props.files[0]?.path ?? NONE;
    pickB.value = props.files[1]?.path ?? NONE;
  },
  { immediate: true }
);

const formatSize = (bytes: number) => (bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`);

const options = computed<SelectOption<string>[]>(() => [
  { value: NONE, label: "— leave empty —" },
  ...props.files.map((f) => ({ value: f.path, label: f.path, hint: formatSize(f.size) })),
]);

const sameFile = computed(() => pickA.value !== NONE && pickA.value === pickB.value);
const nothingPicked = computed(() => pickA.value === NONE && pickB.value === NONE);

function confirm() {
  emit("confirm", { A: pickA.value || null, B: pickB.value || null });
}
</script>

<template>
  <AppModal v-model="open" title="Choose files from the ZIP" :description="`${fileName} · ${files.length} source files`" size="md" body-class="px-5 py-4">
    <div class="flex flex-col gap-4">
      <div class="flex flex-col gap-1.5">
        <span class="text-label-caps font-label-caps uppercase text-on-surface-variant">Source A</span>
        <AppSelect
          v-model="pickA"
          :options="options"
          aria-label="File for Source A"
          :min-menu-width="360"
          button-class="w-full justify-between rounded-lg border border-outline-variant bg-surface px-3 py-2 hover:bg-surface-container-high"
          class="w-full"
        />
      </div>
      <div class="flex flex-col gap-1.5">
        <span class="text-label-caps font-label-caps uppercase text-on-surface-variant">Source B</span>
        <AppSelect
          v-model="pickB"
          :options="options"
          aria-label="File for Source B"
          :min-menu-width="360"
          button-class="w-full justify-between rounded-lg border border-outline-variant bg-surface px-3 py-2 hover:bg-surface-container-high"
          class="w-full"
        />
      </div>

      <p v-if="sameFile" class="text-body-sm text-tertiary">Source A and Source B are the same file.</p>
      <p v-if="truncated" class="text-body-sm text-on-surface-variant">This archive is very large - only the first entries are listed.</p>
      <details v-if="skipped.length" class="text-body-sm text-on-surface-variant">
        <summary class="cursor-pointer select-none">{{ skipped.length }} file{{ skipped.length === 1 ? "" : "s" }} skipped</summary>
        <ul class="mt-2 max-h-32 space-y-0.5 overflow-auto font-code-sm text-code-sm">
          <li v-for="s in skipped" :key="s.path" class="flex justify-between gap-3">
            <span class="truncate">{{ s.path }}</span>
            <span class="shrink-0 text-on-surface-variant/70">{{ s.reason }}</span>
          </li>
        </ul>
      </details>
    </div>

    <template #footer>
      <button
        type="button"
        class="rounded-lg border border-outline-variant px-4 py-2 text-body-sm font-medium text-on-surface transition-colors hover:bg-surface-container-high"
        @click="open = false"
      >
        Cancel
      </button>
      <button
        type="button"
        :disabled="nothingPicked || loading"
        class="rounded-lg bg-primary px-4 py-2 text-body-sm font-bold text-on-primary transition-all hover:bg-primary-container active:scale-[0.98] disabled:opacity-50"
        @click="confirm"
      >
        {{ loading ? "Loading…" : "Load into editors" }}
      </button>
    </template>
  </AppModal>
</template>
