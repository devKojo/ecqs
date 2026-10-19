<script lang="ts">
// Shared across every open modal so stacked/overlapping ones don't unlock page
// scrolling while another is still open.
let scrollLocks = 0;
let savedOverflow = "";

function lockScroll() {
  if (scrollLocks++ === 0) {
    savedOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
}

function unlockScroll() {
  if (scrollLocks > 0 && --scrollLocks === 0) document.body.style.overflow = savedOverflow;
}

const FOCUSABLE = 'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
</script>

<script setup lang="ts">
// Themed dialog used for confirmations and the full-screen result views:
// dimmed backdrop, Esc / backdrop-click / close button to dismiss, focus moved
// into the dialog on open and returned to the trigger on close, Tab kept
// inside while open, and background scrolling locked.
const props = withDefaults(
  defineProps<{
    title?: string;
    description?: string;
    size?: "sm" | "md" | "lg" | "xl";
    // Fixed 90vh dialog (for content that fills the screen) instead of fitting its content.
    tall?: boolean;
    closeOnBackdrop?: boolean;
    hideClose?: boolean;
    bodyClass?: string;
  }>(),
  { title: undefined, description: undefined, bodyClass: undefined, size: "md", closeOnBackdrop: true }
);

const open = defineModel<boolean>({ default: false });
const emit = defineEmits<{ close: [] }>();

const dialog = ref<HTMLElement | null>(null);
const titleId = `${useId()}-title`;
let previouslyFocused: HTMLElement | null = null;
let locked = false;

const SIZE_CLASSES = { sm: "max-w-md", md: "max-w-xl", lg: "max-w-3xl", xl: "max-w-6xl" } as const;

function close() {
  open.value = false;
  emit("close");
}

function visibleFocusables(): HTMLElement[] {
  return Array.from(dialog.value?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter((el) => el.offsetParent !== null);
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === "Escape") {
    event.stopPropagation();
    close();
    return;
  }
  if (event.key !== "Tab") return;

  const items = visibleFocusables();
  if (!items.length) {
    event.preventDefault();
    dialog.value?.focus();
    return;
  }
  const first = items[0]!;
  const last = items[items.length - 1]!;
  const active = document.activeElement;
  if (event.shiftKey && (active === first || active === dialog.value)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
}

function onBackdropMouseDown() {
  if (props.closeOnBackdrop) close();
}

watch(
  open,
  async (isOpen) => {
    if (!import.meta.client) return;
    if (isOpen) {
      previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (!locked) {
        lockScroll();
        locked = true;
      }
      await nextTick();
      // An element marked data-autofocus (e.g. Cancel in a destructive confirm) wins over the first focusable.
      const preferred = dialog.value?.querySelector<HTMLElement>("[data-autofocus]");
      (preferred ?? visibleFocusables()[0] ?? dialog.value)?.focus();
    } else {
      if (locked) {
        unlockScroll();
        locked = false;
      }
      previouslyFocused?.focus?.();
      previouslyFocused = null;
    }
  },
  { immediate: true }
);

onBeforeUnmount(() => {
  if (locked) unlockScroll();
});
</script>

<template>
  <Teleport to="body">
    <Transition
      enter-active-class="transition-opacity duration-150"
      enter-from-class="opacity-0"
      leave-active-class="transition-opacity duration-100"
      leave-to-class="opacity-0"
    >
      <div v-if="open" class="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4 sm:p-6" @mousedown.self="onBackdropMouseDown">
        <div
          ref="dialog"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="title ? titleId : undefined"
          tabindex="-1"
          class="flex max-h-full w-full flex-col overflow-hidden rounded-xl border border-outline-variant bg-surface-container-lowest shadow-2xl outline-none"
          :class="[SIZE_CLASSES[size], tall ? 'h-[90vh]' : '']"
          @keydown="onKeydown"
        >
          <header v-if="title || $slots.header" class="flex shrink-0 items-start justify-between gap-3 border-b border-outline-variant bg-surface-container-highest px-5 py-3">
            <div class="min-w-0">
              <h2 v-if="title" :id="titleId" class="font-headline-md text-headline-md text-on-surface">{{ title }}</h2>
              <p v-if="description" class="mt-0.5 text-body-sm text-on-surface-variant">{{ description }}</p>
            </div>
            <div class="flex shrink-0 items-center gap-2">
              <slot name="header" />
              <button
                v-if="!hideClose"
                type="button"
                class="flex items-center rounded-md border border-outline-variant p-1.5 text-on-surface-variant transition-colors hover:bg-surface-container-high"
                aria-label="Close"
                title="Close"
                @click="close"
              >
                <span class="material-symbols-outlined text-[18px]">close</span>
              </button>
            </div>
          </header>

          <div class="min-h-0 flex-1 overflow-y-auto" :class="bodyClass">
            <slot />
          </div>

          <footer v-if="$slots.footer" class="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-outline-variant bg-surface-container-low px-5 py-3">
            <slot name="footer" />
          </footer>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>
