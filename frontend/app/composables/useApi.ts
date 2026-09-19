export interface ApiError extends Error {
  status?: number;
}

export function useApi() {
  const config = useRuntimeConfig();
  const auth = useAuthStore();

  async function request<T>(path: string, options: Parameters<typeof $fetch>[1] = {}): Promise<T> {
    try {
      return await $fetch<T>(path, {
        baseURL: config.public.apiBase,
        ...options,
        headers: {
          ...(options?.headers as Record<string, string> | undefined),
          ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
        },
      });
    } catch (err: unknown) {
      const fetchErr = err as { response?: { status?: number; _data?: { error?: string } }; message?: string };
      const message = fetchErr.response?._data?.error || fetchErr.message || "Request failed";
      const apiError: ApiError = new Error(message);
      apiError.status = fetchErr.response?.status;
      throw apiError;
    }
  }

  return { request };
}
