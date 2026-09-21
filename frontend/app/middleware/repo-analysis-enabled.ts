// Guards direct navigation to Repo-Analysis-only pages (Projects,
// Submissions) the same way the layout's nav links are gated - visiting
// the URL directly while the feature is disabled redirects to the
// dashboard instead of showing a page whose backend calls will 503.
export default defineNuxtRouteMiddleware(async () => {
  if (import.meta.server) return;

  const featureFlags = useFeatureFlagsStore();
  await featureFlags.load();
  if (!featureFlags.repoAnalysisEnabled) {
    return navigateTo("/dashboard");
  }
});
