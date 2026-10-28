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
// The cookie holds only the signed token - never the user profile - and the token is verified against the
// API (restore) before the session is trusted, so editing the cookie can't impersonate anyone or unlock a
// page: an altered token fails the signature check and the session is dropped.
// Must be called synchronously (before any await) to keep the Nuxt context.
function useAuthCookie() {
  return useCookie<string | null>(COOKIE_KEY, {
    maxAge: COOKIE_MAX_AGE,
    sameSite: "strict",
    // Only sent over HTTPS outside local development.
    secure: !import.meta.dev,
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
    isAuthenticated: (state) => Boolean(state.token && state.user),
  },
  actions: {
    // Verifies the cookie's token with the API and loads the profile from it. Anything that doesn't verify
    // (tampered, expired, malformed, user deleted) clears the session.
    async restore() {
      const cookie = useAuthCookie();
      const config = useRuntimeConfig();
      const stored = cookie.value;
      if (typeof stored !== "string" || !stored) {
        this.clear(cookie);
        return;
      }
      try {
        const user = await $fetch<AuthUser>("/users/me", {
          baseURL: config.public.apiBase,
          headers: { Authorization: `Bearer ${stored}` },
        });
        this.user = user;
        this.token = stored;
      } catch (err) {
        const status = apiErrorStatus(err);
        // A rejected token is dropped; if the API is merely unreachable keep the token but not an unverified user.
        if (status === 401 || status === 403 || status === 404 || status === 400) this.clear(cookie);
        else {
          this.user = null;
          this.token = null;
        }
      }
    },
    clear(cookie = useAuthCookie()) {
      this.user = null;
      this.token = null;
      cookie.value = null;
    },
    persist(result: AuthResult, cookie = useAuthCookie()) {
      this.user = result.user;
      this.token = result.token;
      cookie.value = result.token;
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
      this.clear();
    },
  },
});
