<script setup lang="ts">
const featureFlags = useFeatureFlagsStore();
const open = ref(false);
const root = ref<HTMLElement | null>(null);

function onDocumentClick(e: MouseEvent) {
  if (open.value && root.value && !root.value.contains(e.target as Node)) open.value = false;
}
onMounted(() => document.addEventListener("click", onDocumentClick));
onBeforeUnmount(() => document.removeEventListener("click", onDocumentClick));

const locked = computed(() => !featureFlags.serverRepoAnalysisEnabled);
const checked = computed(() => featureFlags.repoAnalysisEnabled);

const route = useRoute();

function toggle() {
  if (locked.value) return;
  featureFlags.setUserRepoAnalysisEnabled(!featureFlags.userRepoAnalysisEnabled);
  // Same redirect the route middleware applies on direct navigation.
  if (!featureFlags.repoAnalysisEnabled && /^\/(projects|submissions)(\/|$)/.test(route.path)) {
    navigateTo("/dashboard");
  }
}
</script>

<template>
  <div ref="root" class="relative">
    <button
      class="p-2 rounded-full hover:bg-surface-container-highest transition-colors"
      title="Config"
      aria-haspopup="menu"
      :aria-expanded="open"
      @click="open = !open"
    >
      <span class="material-symbols-outlined text-on-surface-variant text-[20px]">settings</span>
    </button>
    <div
      v-if="open"
      role="menu"
      class="absolute right-0 mt-2 w-72 bg-surface-container border border-outline-variant rounded shadow-lg p-md z-50"
    >
      <p class="text-label-caps font-label-caps text-on-surface-variant mb-3">Features</p>
      <label class="flex items-start justify-between gap-3" :class="locked ? 'opacity-60' : 'cursor-pointer'">
        <span>
          <span class="block text-body-sm text-on-surface">Repo Analysis</span>
          <span class="block text-body-sm text-on-surface-variant">
            {{ locked ? "Disabled by the server (REPO_ANALYSIS_ENABLED)." : "Projects, submissions and dashboard analysis section." }}
          </span>
        </span>
        <button
          type="button"
          role="switch"
          :aria-checked="checked"
          :aria-label="'Repo Analysis'"
          :disabled="locked"
          class="relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border border-outline-variant transition-colors disabled:cursor-not-allowed"
          :class="checked ? 'bg-primary' : 'bg-surface-container-highest'"
          @click.prevent="toggle"
        >
          <span
            class="inline-block h-3.5 w-3.5 rounded-full shadow transition-transform"
            :class="checked ? 'translate-x-[18px] bg-on-primary' : 'translate-x-0.5 bg-on-surface-variant'"
          />
        </button>
      </label>
    </div>
  </div>
</template>
