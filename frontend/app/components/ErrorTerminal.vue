<script setup lang="ts">
const props = defineProps<{
  message: string;
  label?: string;
  preClass?: string;
}>();

const copied = ref(false);
async function copyMessage() {
  const clipboardSucceeded = await Promise.race([
    navigator.clipboard?.writeText(props.message).then(() => true, () => false) ?? Promise.resolve(false),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 400)),
  ]);
  if (!clipboardSucceeded) {
    // navigator.clipboard.writeText() can reject OR hang indefinitely with no
    // user-activation/permission context - fall back to the classic
    // execCommand("copy") textarea trick rather than failing with no feedback.
    const textarea = document.createElement("textarea");
    textarea.value = props.message;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    try {
      document.execCommand("copy");
    } catch {
      // Nothing more we can do - both copy paths are unavailable in this context.
    }
    document.body.removeChild(textarea);
  }
  copied.value = true;
  setTimeout(() => (copied.value = false), 1500);
}
</script>

<template>
  <div class="relative rounded-lg bg-[#1e1e1e] border border-outline-variant overflow-hidden">
    <div class="flex items-center justify-between px-3 py-1.5 bg-neutral-900 border-b border-neutral-800">
      <span class="font-code-sm text-code-sm text-neutral-500 uppercase tracking-wider">{{ label ?? "Error" }}</span>
      <button
        class="p-1 rounded hover:bg-neutral-800 transition-colors flex items-center gap-1 text-neutral-400"
        :title="copied ? 'Copied!' : `Copy ${(label ?? 'error').toLowerCase()}`"
        @click="copyMessage"
      >
        <span class="material-symbols-outlined text-[14px]" :class="copied ? 'text-primary' : ''">{{ copied ? "check" : "content_copy" }}</span>
      </button>
    </div>
    <pre class="p-3 font-code-xs text-code-xs text-neutral-300 overflow-x-auto whitespace-pre-wrap" :class="preClass ?? 'max-h-64 overflow-y-auto'">{{ message }}</pre>
  </div>
</template>
