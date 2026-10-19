<script setup lang="ts" generic="T extends string | number | boolean | null">
import type { SelectOption } from "~/types/ui";

// A themed, keyboard-accessible replacement for the native <select>: the open
// list of a native select is drawn by the OS and ignores the app's light/dark
// theme. The list is teleported to <body> and positioned with fixed coords so
// it is never clipped by an overflow-hidden ancestor (editor panels, drawers),
// and flips above the trigger when there is no room below (the workspace's
// bottom action bar).
//
// Focus stays on the trigger the whole time (aria-activedescendant), so the
// usual combobox keys work: Up/Down/Home/End, Enter/Space to pick, Esc to
// close, and typing to jump to a matching option.
const props = withDefaults(
  defineProps<{
    options: SelectOption<T>[];
    ariaLabel?: string;
    placeholder?: string;
    placement?: "bottom" | "top" | "auto";
    align?: "start" | "end";
    disabled?: boolean;
    buttonClass?: string;
    minMenuWidth?: number;
  }>(),
  { ariaLabel: undefined, buttonClass: undefined, placement: "auto", align: "start", placeholder: "Select…", minMenuWidth: 160 }
);

const model = defineModel<T>();

const MAX_MENU_HEIGHT = 288;
const VIEWPORT_MARGIN = 8;

const open = ref(false);
const activeIndex = ref(-1);
const trigger = ref<HTMLButtonElement | null>(null);
const menu = ref<HTMLElement | null>(null);
const uid = useId();
const menuId = `${uid}-menu`;
const optionId = (i: number) => `${uid}-opt-${i}`;

const menuStyle = ref<Record<string, string>>({});

const selectedIndex = computed(() => props.options.findIndex((o) => o.value === model.value));
const selectedOption = computed(() => props.options[selectedIndex.value] ?? null);

function placeMenu() {
  const el = trigger.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const width = Math.max(rect.width, props.minMenuWidth);
  const spaceBelow = window.innerHeight - rect.bottom - VIEWPORT_MARGIN;
  const spaceAbove = rect.top - VIEWPORT_MARGIN;
  const wanted = Math.min(props.options.length * 40 + 8, MAX_MENU_HEIGHT);
  const above = props.placement === "top" || (props.placement === "auto" && spaceBelow < wanted && spaceAbove > spaceBelow);
  const maxHeight = Math.max(120, Math.min(MAX_MENU_HEIGHT, above ? spaceAbove : spaceBelow));
  const rawLeft = props.align === "end" ? rect.right - width : rect.left;
  const left = Math.min(Math.max(VIEWPORT_MARGIN, rawLeft), Math.max(VIEWPORT_MARGIN, window.innerWidth - width - VIEWPORT_MARGIN));

  menuStyle.value = {
    left: `${left}px`,
    width: `${width}px`,
    maxHeight: `${maxHeight}px`,
    ...(above ? { bottom: `${window.innerHeight - rect.top + 4}px` } : { top: `${rect.bottom + 4}px` }),
  };
}

function firstEnabled(from: number, step: 1 | -1): number {
  const n = props.options.length;
  for (let k = 0; k < n; k++) {
    const i = (((from + step * k) % n) + n) % n;
    if (!props.options[i]?.disabled) return i;
  }
  return -1;
}

function scrollActiveIntoView() {
  menu.value?.querySelector<HTMLElement>(`#${CSS.escape(optionId(activeIndex.value))}`)?.scrollIntoView({ block: "nearest" });
}

function openMenu() {
  if (props.disabled || !props.options.length) return;
  placeMenu();
  activeIndex.value = selectedIndex.value >= 0 ? selectedIndex.value : firstEnabled(0, 1);
  open.value = true;
  nextTick(scrollActiveIntoView);
}

function closeMenu(refocus = true) {
  open.value = false;
  if (refocus) trigger.value?.focus();
}

function choose(i: number) {
  const option = props.options[i];
  if (!option || option.disabled) return;
  model.value = option.value;
  closeMenu();
}

function move(step: 1 | -1) {
  const next = firstEnabled(activeIndex.value + step, step);
  if (next >= 0) activeIndex.value = next;
  nextTick(scrollActiveIntoView);
}

let typeahead = "";
let typeaheadTimer: ReturnType<typeof setTimeout> | null = null;

function onKeydown(event: KeyboardEvent) {
  if (props.disabled) return;
  const { key } = event;

  if (!open.value) {
    if (key === "ArrowDown" || key === "ArrowUp" || key === "Enter" || key === " ") {
      event.preventDefault();
      openMenu();
    }
    return;
  }

  if (key === "Escape") {
    // Don't let an enclosing modal also treat this Esc as "close me".
    event.preventDefault();
    event.stopPropagation();
    closeMenu();
  } else if (key === "ArrowDown") {
    event.preventDefault();
    move(1);
  } else if (key === "ArrowUp") {
    event.preventDefault();
    move(-1);
  } else if (key === "Home") {
    event.preventDefault();
    activeIndex.value = firstEnabled(0, 1);
    nextTick(scrollActiveIntoView);
  } else if (key === "End") {
    event.preventDefault();
    activeIndex.value = firstEnabled(props.options.length - 1, -1);
    nextTick(scrollActiveIntoView);
  } else if (key === "Enter" || key === " ") {
    event.preventDefault();
    choose(activeIndex.value);
  } else if (key === "Tab") {
    closeMenu(false);
  } else if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
    typeahead += key.toLowerCase();
    if (typeaheadTimer) clearTimeout(typeaheadTimer);
    typeaheadTimer = setTimeout(() => (typeahead = ""), 600);
    const hit = props.options.findIndex((o) => !o.disabled && o.label.toLowerCase().startsWith(typeahead));
    if (hit >= 0) {
      activeIndex.value = hit;
      nextTick(scrollActiveIntoView);
    }
  }
}

function onDocumentPointerDown(event: PointerEvent) {
  const target = event.target as Node;
  if (trigger.value?.contains(target) || menu.value?.contains(target)) return;
  closeMenu(false);
}

function onViewportChange(event: Event) {
  // Scrolling the list itself must not dismiss it.
  if (event.target instanceof Node && menu.value?.contains(event.target)) return;
  closeMenu(false);
}

watch(open, (isOpen) => {
  if (isOpen) {
    document.addEventListener("pointerdown", onDocumentPointerDown, true);
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("scroll", onViewportChange, true);
  } else {
    document.removeEventListener("pointerdown", onDocumentPointerDown, true);
    window.removeEventListener("resize", onViewportChange);
    window.removeEventListener("scroll", onViewportChange, true);
  }
});

onBeforeUnmount(() => {
  document.removeEventListener("pointerdown", onDocumentPointerDown, true);
  window.removeEventListener("resize", onViewportChange);
  window.removeEventListener("scroll", onViewportChange, true);
  if (typeaheadTimer) clearTimeout(typeaheadTimer);
});
</script>

<template>
  <div class="inline-flex min-w-0">
    <button
      ref="trigger"
      type="button"
      role="combobox"
      aria-haspopup="listbox"
      :aria-expanded="open"
      :aria-controls="open ? menuId : undefined"
      :aria-label="ariaLabel"
      :aria-activedescendant="open && activeIndex >= 0 ? optionId(activeIndex) : undefined"
      :disabled="disabled"
      class="inline-flex min-w-0 items-center gap-1.5 text-left text-body-sm text-on-surface outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/40 disabled:cursor-not-allowed disabled:opacity-50"
      :class="buttonClass ?? 'rounded-md px-2 py-1.5 hover:bg-surface-container-high'"
      @click="open ? closeMenu() : openMenu()"
      @keydown="onKeydown"
    >
      <slot name="trigger" :option="selectedOption" :open="open">
        <span class="truncate">{{ selectedOption?.label ?? placeholder }}</span>
      </slot>
      <span class="material-symbols-outlined shrink-0 text-[18px] text-on-surface-variant transition-transform duration-150" :class="open ? 'rotate-180' : ''">
        expand_more
      </span>
    </button>

    <Teleport to="body">
      <Transition
        enter-active-class="transition duration-100 ease-out"
        enter-from-class="opacity-0 scale-95"
        leave-active-class="transition duration-75 ease-in"
        leave-to-class="opacity-0 scale-95"
      >
        <ul
          v-if="open"
          :id="menuId"
          ref="menu"
          role="listbox"
          :aria-label="ariaLabel"
          class="fixed z-[200] overflow-auto rounded-lg border border-outline-variant bg-surface-container-highest py-1 shadow-xl"
          :style="menuStyle"
          @pointerdown.prevent
        >
          <li
            v-for="(option, i) in options"
            :id="optionId(i)"
            :key="String(option.value)"
            role="option"
            :aria-selected="option.value === model"
            :aria-disabled="option.disabled || undefined"
            class="flex cursor-pointer items-start gap-2 px-3 py-2 text-body-sm"
            :class="[
              option.disabled ? 'cursor-not-allowed opacity-40' : '',
              i === activeIndex ? 'bg-primary/10' : '',
              option.value === model ? 'text-primary font-medium' : 'text-on-surface',
            ]"
            @pointermove="!option.disabled && (activeIndex = i)"
            @click="choose(i)"
          >
            <span class="material-symbols-outlined mt-0.5 shrink-0 text-[16px]" :class="option.value === model ? '' : 'invisible'">check</span>
            <span class="min-w-0">
              <span class="block truncate">{{ option.label }}</span>
              <span v-if="option.hint" class="block text-[11px] leading-snug text-on-surface-variant">{{ option.hint }}</span>
            </span>
          </li>
        </ul>
      </Transition>
    </Teleport>
  </div>
</template>
