// Resolves the project a submission belongs to, for building breadcrumb
// trails on the analysis sub-pages (they only carry a submissionId, not a
// project name). Two small lookups (submission -> project), cached per
// submissionId for the lifetime of the composable instance.
export function useProjectBreadcrumb(submissionId: Ref<string | undefined | null>) {
  const { request } = useApi();
  const projectId = ref<string | null>(null);
  const projectName = ref<string | null>(null);

  watch(
    submissionId,
    async (id) => {
      if (!id) return;
      try {
        const submission = await request<{ projectId: string }>(`/submissions/${id}`);
        projectId.value = submission.projectId;
        const project = await request<{ name: string }>(`/projects/${submission.projectId}`);
        projectName.value = project.name;
      } catch {
        projectId.value = null;
        projectName.value = null;
      }
    },
    { immediate: true }
  );

  return { projectId, projectName };
}
