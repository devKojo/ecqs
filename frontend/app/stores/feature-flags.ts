import { defineStore } from "pinia";

// Fetched live from the backend (GET /config) rather than baked into the
// build at nuxt.config.ts's runtimeConfig, so toggling REPO_ANALYSIS_ENABLED
// on the backend takes effect for every client on next load, without a
// frontend redeploy.
export const useFeatureFlagsStore = defineStore("feature-flags", {
  state: () => ({
    repoAnalysisEnabled: true,
    loaded: false,
  }),
  actions: {
    async load() {
      if (this.loaded) return;
      const config = useRuntimeConfig();
      try {
        const result = await $fetch<{ repoAnalysisEnabled: boolean }>("/config", { baseURL: config.public.apiBase });
        this.repoAnalysisEnabled = result.repoAnalysisEnabled;
      } catch {
        // Fail open - an unreachable /config shouldn't hide the feature
        // for everyone, just leaves the flag at its default (enabled).
      } finally {
        this.loaded = true;
      }
    },
  },
});
