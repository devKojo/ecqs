<script setup lang="ts">
import type { UploadProgress } from "~/composables/useSourceUpload";

// Click-or-drop target for a file upload. Shows live progress while the file
// goes to S3 and is processed, and any error from the last attempt.
const props = withDefaults(
  defineProps<{
    label: string;
    hint?: string;
    accept?: string;
    progress?: UploadProgress | null;
    error?: string;
  }>(),
  { hint: undefined, accept: undefined, progress: null, error: "" }
);

const emit = defineEmits<{ select: [File] }>();

const dragging = ref(false);
const input = ref<HTMLInputElement | null>(null);
const busy = computed(() => props.progress !== null);

const STAGE_LABEL = { preparing: "Preparing…", uploading: "Uploading to S3", processing: "Reading file…" } as const;

function pick(file: File | undefined) {
  if (file && !busy.value) emit("select", file);
}

function onChange(event: Event) {
  const el = event.target as HTMLInputElement;
  pick(el.files?.[0]);
  el.value = ""; // allow re-selecting the same file
}

function onDrop(event: DragEvent) {
  dragging.value = false;
  pick(event.dataTransfer?.files?.[0]);
}
</script>

<template>
  <div class="flex flex-1 flex-col gap-1.5">
    <div
      role="button"
      tabindex="0"
      :aria-label="label"
      :aria-busy="busy"
      class="relative flex flex-col items-center justify-center gap-1 overflow-hidden rounded-lg border border-dashed px-4 py-3 text-center transition-colors outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      :class="[
        dragging ? 'border-primary bg-primary/10' : error ? 'border-error' : 'border-outline-variant hover:bg-surface-container-high',
        busy ? 'cursor-progress' : 'cursor-pointer',
      ]"
      @click="!busy && input?.click()"
      @keydown.enter.prevent="!busy && input?.click()"
      @keydown.space.prevent="!busy && input?.click()"
      @dragover.prevent="!busy && (dragging = true)"
      @dragleave.prevent="dragging = false"
      @drop.prevent="onDrop"
    >
      <template v-if="progress">
        <span class="text-body-sm font-medium text-on-surface truncate max-w-full">{{ progress.name }}</span>
        <span class="text-[11px] text-on-surface-variant">
          {{ STAGE_LABEL[progress.stage] }}<template v-if="progress.stage === 'uploading'"> · {{ progress.percent }}%</template>
        </span>
        <span class="absolute inset-x-0 bottom-0 h-1 bg-surface-container-highest">
          <span
            class="block h-full bg-primary transition-[width] duration-150"
            :class="progress.stage === 'uploading' ? '' : 'animate-pulse w-full'"
            :style="progress.stage === 'uploading' ? { width: `${progress.percent}%` } : undefined"
          />
        </span>
      </template>
      <template v-else>
        <span class="flex items-center gap-2 text-body-sm text-on-surface-variant">
          <span class="material-symbols-outlined text-[18px]">{{ dragging ? "file_download" : "cloud_upload" }}</span>
          {{ dragging ? "Drop to upload" : label }}
        </span>
        <span v-if="hint" class="text-[11px] text-on-surface-variant/80">{{ hint }}</span>
      </template>
      <input ref="input" type="file" class="hidden" :accept="accept" tabindex="-1" @change="onChange">
    </div>
    <p v-if="error" class="text-[12px] text-error" role="alert">{{ error }}</p>
  </div>
</template>
