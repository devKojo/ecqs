<script setup lang="ts">
const { toasts, dismiss } = useToast();

const TONE = {
  info: { icon: "info", classes: "text-primary" },
  success: { icon: "check_circle", classes: "text-primary" },
  error: { icon: "error", classes: "text-error" },
} as const;

function runAction(id: number, action?: () => void) {
  action?.();
  dismiss(id);
}
</script>

<template>
  <Teleport to="body">
    <div class="pointer-events-none fixed bottom-6 lg:bottom-24 left-1/2 z-[150] flex w-full max-w-md -translate-x-1/2 flex-col items-center gap-2 px-4" aria-live="polite">
      <TransitionGroup
        enter-active-class="transition duration-200 ease-out"
        enter-from-class="translate-y-2 opacity-0"
        leave-active-class="transition duration-150 ease-in"
        leave-to-class="opacity-0"
      >
        <div
          v-for="toast in toasts"
          :key="toast.id"
          role="status"
          class="pointer-events-auto flex w-full items-center gap-3 rounded-lg border border-outline-variant bg-surface-container-highest px-4 py-3 shadow-lg"
        >
          <span class="material-symbols-outlined shrink-0 text-[20px]" :class="TONE[toast.tone].classes">{{ TONE[toast.tone].icon }}</span>
          <span class="min-w-0 flex-1 text-body-sm text-on-surface">{{ toast.message }}</span>
          <button
            v-if="toast.actionLabel"
            type="button"
            class="shrink-0 text-label-caps font-label-caps text-primary hover:underline"
            @click="runAction(toast.id, toast.onAction)"
          >
            {{ toast.actionLabel }}
          </button>
          <button type="button" class="shrink-0 text-on-surface-variant hover:text-on-surface" aria-label="Dismiss" @click="dismiss(toast.id)">
            <span class="material-symbols-outlined text-[16px]">close</span>
          </button>
        </div>
      </TransitionGroup>
    </div>
  </Teleport>
</template>
