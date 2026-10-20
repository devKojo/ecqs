<script setup lang="ts">
// The documentation is authored once, in the repository's docs/ folder, and rendered by DocsViewer.
import docsSource from "../../../../docs/TECHNICAL_DOCUMENTATION.md?raw";

definePageMeta({ middleware: "auth", layout: "app" });
</script>

<template>
  <DocsViewer
    :source="docsSource"
    kicker="Documentation"
    intro="How the platform works: architecture, analysis design, the ECQS scoring methodology and formulas, weighting profiles, refactor and comparison, with academic references."
    pdf-filename="ECQS-Technical-Documentation.pdf"
  />
</template>
