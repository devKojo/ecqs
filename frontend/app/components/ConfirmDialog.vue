<script setup lang="ts">
// Replaces window.confirm(): same question/answer flow, but themed, keyboard
// accessible, and the destructive choice is never the default focus (Cancel is
// marked data-autofocus, so it receives focus when the dialog opens).
withDefaults(
  defineProps<{
    title: string;
    message?: string;
    confirmLabel?: string;
    cancelLabel?: string;
    tone?: "danger" | "primary";
    loading?: boolean;
  }>(),
  { message: undefined, confirmLabel: "Confirm", cancelLabel: "Cancel", tone: "primary" }
);

const open = defineModel<boolean>({ default: false });
const emit = defineEmits<{ confirm: [] }>();
</script>

<template>
  <AppModal v-model="open" :title="title" size="sm" body-class="px-5 py-4">
    <p v-if="message" class="text-body-sm text-on-surface-variant">{{ message }}</p>
    <slot />
    <template #footer>
      <button
        type="button"
        data-autofocus
        class="rounded-lg border border-outline-variant px-4 py-2 text-body-sm font-medium text-on-surface transition-colors hover:bg-surface-container-high"
        @click="open = false"
      >
        {{ cancelLabel }}
      </button>
      <button
        type="button"
        :disabled="loading"
        class="rounded-lg px-4 py-2 text-body-sm font-bold transition-all active:scale-[0.98] disabled:opacity-60"
        :class="tone === 'danger' ? 'bg-error text-on-error hover:opacity-90' : 'bg-primary text-on-primary hover:bg-primary-container'"
        @click="emit('confirm')"
      >
        {{ loading ? "Working…" : confirmLabel }}
      </button>
    </template>
  </AppModal>
</template>
