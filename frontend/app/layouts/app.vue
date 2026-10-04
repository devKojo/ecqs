<script setup lang="ts">
const auth = useAuthStore();
const featureFlags = useFeatureFlagsStore();
onMounted(() => {
  if (auth.isAuthenticated) featureFlags.load();
});

function logout() {
  auth.logout();
  // Don't leave the previous user's code and results in the workspace.
  useWorkspaceStore().clearWorkspace();
  try {
    sessionStorage.removeItem("ecqs.workspace");
  } catch {
    // storage unavailable - nothing to clear
  }
  navigateTo("/login");
}
</script>

<template>
  <div class="bg-background font-body-sm text-on-background min-h-screen selection:bg-primary-container selection:text-on-primary-container">
    <AppToaster />
    <header class="fixed top-0 left-0 w-full z-50 flex justify-between items-center px-margin h-16 bg-surface-container border-b border-outline-variant">
      <div class="flex items-center gap-8">
        <NuxtLink to="/dashboard" class="font-display-lg text-headline-md font-bold text-primary tracking-tight">ECQS</NuxtLink>
        <nav class="hidden md:flex items-center gap-6">
          <NuxtLink class="font-body-sm text-body-sm text-on-surface-variant hover:text-primary transition-colors pb-1" active-class="text-primary font-bold border-b-2 border-primary" to="/dashboard">Dashboard</NuxtLink>
          <NuxtLink v-if="featureFlags.repoAnalysisEnabled" class="font-body-sm text-body-sm text-on-surface-variant hover:text-primary transition-colors pb-1" active-class="text-primary font-bold border-b-2 border-primary" to="/projects">Projects</NuxtLink>
          <NuxtLink class="font-body-sm text-body-sm text-on-surface-variant hover:text-primary transition-colors pb-1" active-class="text-primary font-bold border-b-2 border-primary" to="/workspace/compare">Workspace</NuxtLink>
          <NuxtLink class="font-body-sm text-body-sm text-on-surface-variant hover:text-primary transition-colors pb-1" active-class="text-primary font-bold border-b-2 border-primary" to="/settings/weight-profiles">Weight Profiles</NuxtLink>
        </nav>
      </div>
      <div class="flex items-center gap-4">
        <ThemeToggleButton />
        <ConfigMenu />
        <span class="text-body-sm text-on-surface-variant hidden md:inline">{{ auth.user?.email }}</span>
        <button class="p-2 rounded-full hover:bg-surface-container-highest transition-colors" title="Log out" @click="logout">
          <span class="material-symbols-outlined text-on-surface-variant text-[20px]">logout</span>
        </button>
      </div>
    </header>

    <aside class="fixed left-0 top-16 bottom-0 w-64 z-40 flex flex-col p-4 gap-2 bg-surface-container-low border-r border-outline-variant">
      <div class="px-3 py-4 mb-2">
        <h2 class="text-headline-md font-headline-md text-on-surface">{{ auth.user?.email?.split("@")[0] ?? "Workspace" }}</h2>
        <p class="text-label-caps font-label-caps text-on-surface-variant opacity-80 mt-1">Enterprise Analysis</p>
      </div>
      <NuxtLink
        v-if="featureFlags.repoAnalysisEnabled"
        to="/submissions/new"
        class="mb-4 w-full bg-primary-container text-on-primary-container rounded border border-outline-variant py-2 px-4 font-label-caps text-label-caps flex items-center justify-center gap-2 hover:bg-primary transition-all hover:text-on-primary"
      >
        <span class="material-symbols-outlined text-[16px]">add</span>
        New Analysis
      </NuxtLink>
      <nav class="flex flex-col gap-1">
        <NuxtLink
          to="/workspace/history"
          class="text-on-surface-variant hover:bg-surface-container-high px-3 py-2 flex items-center gap-3 rounded transition-all active:scale-[0.98]"
          active-class="bg-surface-container-high text-primary"
        >
          <span class="material-symbols-outlined text-[18px]">history</span>
          <span class="font-label-caps text-label-caps tracking-wider">History</span>
        </NuxtLink>
        <NuxtLink
          v-if="featureFlags.repoAnalysisEnabled"
          to="/projects"
          class="text-on-surface-variant hover:bg-surface-container-high px-3 py-2 flex items-center gap-3 rounded transition-all active:scale-[0.98]"
          active-class="bg-surface-container-high text-primary"
        >
          <span class="material-symbols-outlined text-[18px]">folder_special</span>
          <span class="font-label-caps text-label-caps tracking-wider">Projects</span>
        </NuxtLink>
      </nav>
    </aside>

    <main class="ml-64 mt-16 p-margin h-[calc(100vh-64px)] overflow-y-auto custom-scrollbar bg-background">
      <slot />
    </main>
  </div>
</template>
