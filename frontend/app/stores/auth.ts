import { defineStore } from "pinia";

export interface AuthUser {
  id: string;
  email: string;
  createdAt: string;
}

interface AuthResult {
  user: AuthUser;
  token: string;
}

const STORAGE_KEY = "ecqs.auth";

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
      if (import.meta.server) return;
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw) as AuthResult;
        this.user = parsed.user;
        this.token = parsed.token;
      } catch {
        localStorage.removeItem(STORAGE_KEY);
      }
    },
    persist(result: AuthResult) {
      this.user = result.user;
      this.token = result.token;
      if (!import.meta.server) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(result));
      }
    },
    async login(email: string, password: string) {
      const config = useRuntimeConfig();
      const result = await $fetch<AuthResult>("/auth/login", {
        baseURL: config.public.apiBase,
        method: "POST",
        body: { email, password },
      });
      this.persist(result);
    },
    async register(email: string, password: string) {
      const config = useRuntimeConfig();
      const result = await $fetch<AuthResult>("/auth/register", {
        baseURL: config.public.apiBase,
        method: "POST",
        body: { email, password },
      });
      this.persist(result);
    },
    logout() {
      this.user = null;
      this.token = null;
      if (!import.meta.server) {
        localStorage.removeItem(STORAGE_KEY);
      }
    },
  },
});
