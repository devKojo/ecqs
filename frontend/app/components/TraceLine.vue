<script setup lang="ts">
import type { TraceNode } from "~/types/trace";
import { spoken } from "~/utils/trace";

// One line of the log (traceability UI spec 4): caret, glyph, name, result, decision. Exactly one of ✓ ✗ ⠋ · is shown;
// colour is never the only cue, and the aria-label reads the result first ("passed: ...", "failed: ...").
const props = defineProps<{ node: TraceNode; depth: number; open: boolean; current: boolean; index: number }>();
const emit = defineEmits<{ select: [index: number] }>();

const NAME_WIDTH: Record<string, string> = { stage: "11ch", check: "17ch", rule: "17ch", inst: "14ch", more: "10ch", defn: "9ch" };
const expandable = computed(() => Boolean(props.node.k?.length));
const caret = computed(() => (expandable.value ? (props.open ? "▾" : "▸") : ""));
const decision = computed(() => props.node.right || (props.node.dec && props.node.dec !== "none" ? props.node.dec : ""));
const flat = computed(() => props.node.t === "cont" || props.node.t === "via");
const glyph = computed(() => (props.node.run ? "run" : props.node.g === "pass" ? "✓" : props.node.g === "fail" ? "✗" : props.node.g === "dim" ? "·" : ""));
const glyphClass = computed(() => (props.node.run ? "run" : props.node.g ?? ""));
</script>

<template>
  <div
    class="tt-row"
    :class="[`t-${node.t}`, { exp: expandable, cur: current }]"
    role="listitem"
    :data-i="index"
    :tabindex="current ? 0 : -1"
    :aria-expanded="expandable ? open : undefined"
    :aria-label="spoken(node)"
    :style="{ paddingLeft: `calc(12px + ${depth} * var(--tt-indent, 24px))` }"
    @click="emit('select', index)"
  >
    <template v-if="flat">
      <span class="tt-caret" />
      <span class="tt-gl" :class="glyphClass">{{ node.t === "cont" && node.g === "dim" ? "·" : "" }}</span>
      <span class="tt-dt" :class="{ dim: node.g === 'dim' || node.t === 'via' }">{{ node.d }}</span>
    </template>
    <template v-else>
      <span class="tt-caret">{{ caret }}</span>
      <span class="tt-gl" :class="glyphClass" aria-hidden="true"><TraceSpinner v-if="node.run" :offset="index" /><template v-else>{{ glyph }}</template></span>
      <span class="tt-nm" :style="{ minWidth: NAME_WIDTH[node.t] ?? '10ch' }">{{ node.n }}</span>
      <span class="tt-dt">{{ node.d }}</span>
      <span v-if="decision" class="tt-dec" :class="node.dec ?? 'none'">{{ decision }}</span>
    </template>
  </div>
</template>
