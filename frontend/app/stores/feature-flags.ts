import { defineStore } from "pinia";

const USER_PREF_KEY = "ecqs:repo-analysis-enabled";

// Two layers: the backend flag (GET /config, driven by REPO_ANALYSIS_ENABLED)
// is the ops-level master switch and is fetched live so it takes effect
// without a frontend redeploy; the per-browser preference (toggled from the
// Config menu) lets a user hide the feature for themselves. The feature is on
// only when both allow it.
export const useFeatureFlagsStore = defineStore("feature-flags", {
  state: () => ({
    serverRepoAnalysisEnabled: true,
    userRepoAnalysisEnabled: true,
    loaded: false,
  }),
  getters: {
    repoAnalysisEnabled: (state) => state.serverRepoAnalysisEnabled && state.userRepoAnalysisEnabled,
  },
  actions: {
    async load() {
      if (this.loaded) return;
      try {
        this.userRepoAnalysisEnabled = localStorage.getItem(USER_PREF_KEY) !== "false";
      } catch {
        // Storage unavailable - leave the preference at its default (enabled).
      }
      const config = useRuntimeConfig();
      try {
        const result = await $fetch<{ repoAnalysisEnabled: boolean }>("/config", { baseURL: config.public.apiBase });
        this.serverRepoAnalysisEnabled = result.repoAnalysisEnabled;
      } catch {
        // Fail open - an unreachable /config shouldn't hide the feature
        // for everyone, just leaves the flag at its default (enabled).
      } finally {
        this.loaded = true;
      }
    },
    // Applies a change made in another tab (the storage event only fires in
    // other tabs, so this never echoes our own write back). A null key means
    // storage was cleared entirely, which resets to the default (enabled).
    syncFromStorageEvent(e: StorageEvent) {
      if (e.key !== null && e.key !== USER_PREF_KEY) return;
      this.userRepoAnalysisEnabled = e.key === null ? true : e.newValue !== "false";
    },
    setUserRepoAnalysisEnabled(enabled: boolean) {
      this.userRepoAnalysisEnabled = enabled;
      try {
        localStorage.setItem(USER_PREF_KEY, String(enabled));
      } catch {
        // Preference just won't persist across reloads.
      }
    },
  },
});
