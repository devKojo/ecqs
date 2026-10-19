import { defineStore } from "pinia";

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  createdAt: string;
}

interface AuthResult {
  user: AuthUser;
  token: string;
}

const COOKIE_KEY = "ecqs.auth";
// Matches the backend's 1h JWT TTL so the cookie doesn't outlive the token.
const COOKIE_MAX_AGE = 60 * 60;

// The session lives in a cookie (not localStorage) so the server can see it
// during SSR; otherwise protected pages render for signed-out visitors before
// the client-side guard redirects them to /login.
// Must be called synchronously (before any await) to keep the Nuxt context.
function useAuthCookie() {
  return useCookie<AuthResult | null>(COOKIE_KEY, {
    maxAge: COOKIE_MAX_AGE,
    sameSite: "lax",
    path: "/",
    default: () => null,
  });
}

export const useAuthStore = defineStore("auth", {
  state: () => ({
    user: null as AuthUser | null,
    token: null as string | null,
  }),
  getters: {
    isAuthenticated: (state) => Boolean(state.token),
  },
  actions: {
    restore() {
      const stored = useAuthCookie().value;
      if (stored?.token && stored.user) {
        this.user = stored.user;
        this.token = stored.token;
      }
    },
    persist(result: AuthResult, cookie = useAuthCookie()) {
      this.user = result.user;
      this.token = result.token;
      cookie.value = result;
    },
    async login(email: string, password: string) {
      const config = useRuntimeConfig();
      const cookie = useAuthCookie();
      let result: AuthResult;
      try {
        result = await $fetch<AuthResult>("/auth/login", {
          baseURL: config.public.apiBase,
          method: "POST",
          body: { email, password },
        });
      } catch (err) {
        // 400 (malformed body) and 401 are both "those credentials didn't work" - never hint which
        // field was wrong.
        const status = apiErrorStatus(err);
        throw new Error(status === 400 || status === 401 ? "Invalid email or password." : friendlyApiMessage(err, "Sign in failed. Please try again."));
      }
      this.persist(result, cookie);
    },
    async register(fullName: string, email: string, password: string) {
      const config = useRuntimeConfig();
      const cookie = useAuthCookie();
      let result: AuthResult;
      try {
        result = await $fetch<AuthResult>("/auth/register", {
          baseURL: config.public.apiBase,
          method: "POST",
          body: { fullName, email, password },
        });
      } catch (err) {
        throw new Error(friendlyApiMessage(err, "Account creation failed. Please try again."));
      }
      this.persist(result, cookie);
    },
    logout() {
      this.user = null;
      this.token = null;
      useAuthCookie().value = null;
    },
  },
});
