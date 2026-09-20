<script setup lang="ts">
const { theme, toggle } = useTheme();
</script>

<template>
  <button
    class="p-2 rounded-full hover:bg-surface-container-highest transition-colors"
    :title="theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'"
    @click="toggle"
  >
    <span class="material-symbols-outlined text-on-surface-variant text-[20px]">{{ theme === "dark" ? "light_mode" : "dark_mode" }}</span>
  </button>
</template>
