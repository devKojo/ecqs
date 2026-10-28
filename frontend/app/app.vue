<script setup lang="ts">
// The single, persistent owner of the <html class="dark"> attribute. Kept
// here (mounted once, never torn down) rather than per-page, because unhead
// merges class lists across every active useHead() source instead of having
// the most specific one win - a second static source anywhere else would
// keep re-appending "dark" on every client-side navigation.
const { theme } = useTheme();
useHead({
  htmlAttrs: {
    class: computed(() => (theme.value === "dark" ? "dark" : "")),
  },
});
</script>

<template>
  <div>
    <NuxtRouteAnnouncer />
    <GlobalLoading />
    <NuxtLayout>
      <NuxtPage />
    </NuxtLayout>
  </div>
</template>
