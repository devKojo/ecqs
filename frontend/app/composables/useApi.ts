export interface ApiError extends Error {
  status?: number;
}

// Every route now requires a valid bearer token (previously only /users/me
// did), so a stale/expired token - the JWT's 1h TTL, not just an invalid
// one - can surface on literally any request. Handle 401 once, here,
// instead of every page needing its own "is this a session problem"
// check: clear the stale session and send the user back to /login with a
// redirect so they land where they were after logging in again.
export async function handleUnauthorized(): Promise<void> {
  const auth = useAuthStore();
  auth.logout();
  const route = useRoute();
  await navigateTo({ path: "/login", query: { redirect: route.fullPath } });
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
      const status = fetchErr.response?.status;
      const message = fetchErr.response?._data?.error || fetchErr.message || "Request failed";
      const apiError: ApiError = new Error(message);
      apiError.status = status;

      if (status === 401) {
        await handleUnauthorized();
      }

      throw apiError;
    }
  }

  return { request };
}
