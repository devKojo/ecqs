<script setup lang="ts">
// /workspace has no page of its own: the workspace lives at /workspace/compare.
definePageMeta({ middleware: "auth" });
await navigateTo("/workspace/compare", { replace: true });
</script>

<template><div /></template>
