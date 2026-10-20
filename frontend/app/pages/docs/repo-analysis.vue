<script setup lang="ts">
import repoSource from "../../../../docs/repo-analysis.md?raw";

definePageMeta({ middleware: "auth", layout: "app" });
</script>

<template>
  <DocsViewer
    :source="repoSource"
    kicker="Documentation · Repo Analysis"
    intro="Everything about analysing a whole Git repository: the pipeline, sampling, repo-only signals, companion indices, AI cost and limits."
    notice="Repo Analysis is feature-flagged and is not part of the current release. This page documents it for reference."
    pdf-filename="ECQS-Repo-Analysis-Documentation.pdf"
  />
</template>
