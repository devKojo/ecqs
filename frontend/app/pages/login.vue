<script setup lang="ts">
definePageMeta({ middleware: "guest" });
useHead({ title: "Sign In | ECQS Platform" });

const auth = useAuthStore();
const route = useRoute();

const email = ref("");
const password = ref("");
const showPassword = ref(false);
const loading = ref(false);
const error = ref("");
const submitted = ref(false);

const emailError = computed(() => (submitted.value ? validateEmail(email.value) : null));
const passwordError = computed(() => (submitted.value && !password.value ? "Password is required" : null));

async function onSubmit() {
  if (loading.value) return; // no double submit
  error.value = "";
  submitted.value = true;
  if (validateEmail(email.value) || !password.value) return;
  loading.value = true;
  try {
    await auth.login(email.value.trim(), password.value);
    await navigateTo(safeRedirect(route.query.redirect));
  } catch (err) {
    error.value = err instanceof Error ? err.message : "Sign in failed";
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <main class="relative z-10 w-full max-w-md px-6 flex flex-col items-center justify-center min-h-screen mx-auto">
    <div class="mesh-background" />
    <ThemeToggleButton class="fixed top-4 right-4 z-20" />
    <div class="card p-8 rounded-xl flex flex-col gap-6 w-full">
      <div class="space-y-2">
        <h1 class="font-headline-md text-headline-md text-on-surface">Sign In to ECQS Platform</h1>
        <p class="font-body-md text-body-md text-on-surface-variant">
          Enter your credentials to access the enterprise analysis suite.
        </p>
      </div>

      <form class="flex flex-col gap-5" novalidate @submit.prevent="onSubmit">
        <div v-if="route.query.reason === 'expired' && !error" role="status" class="text-body-sm text-on-surface bg-surface-container-high border border-outline-variant rounded-lg px-3 py-2 flex items-center gap-2">
          <span class="material-symbols-outlined text-[18px] text-primary">info</span>
          Your session has expired. Please sign in again to continue.
        </div>

        <div v-if="error" role="alert" class="text-body-sm text-error bg-error-container/20 border border-error rounded-lg px-3 py-2">
          {{ error }}
        </div>

        <div class="flex flex-col gap-1.5">
          <label class="font-label-caps text-label-caps text-on-surface-variant uppercase" for="email">Email Address</label>
          <div class="relative flex items-center">
            <span class="material-symbols-outlined absolute left-3 text-on-surface-variant" style="font-size: 18px">mail</span>
            <input
              id="email"
              v-model="email"
              name="email"
              placeholder="name@company.com"
              type="email"
              autocomplete="email"
              :aria-invalid="Boolean(emailError)"
              class="w-full pl-10 pr-4 py-2.5 bg-surface-container-lowest border rounded-lg font-body-md text-body-md input-field transition-all"
              :class="emailError ? 'border-error' : 'border-outline-variant'"
            >
          </div>
          <p v-if="emailError" class="font-body-sm text-body-sm text-error">{{ emailError }}</p>
        </div>

        <div class="flex flex-col gap-1.5">
          <div class="flex justify-between items-center">
            <label class="font-label-caps text-label-caps text-on-surface-variant uppercase" for="password">Password</label>
            <a class="font-body-sm text-body-sm text-primary hover:underline transition-colors" href="#">Forgot Password?</a>
          </div>
          <div class="relative flex items-center">
            <span class="material-symbols-outlined absolute left-3 text-on-surface-variant" style="font-size: 18px">lock</span>
            <input
              id="password"
              v-model="password"
              name="password"
              placeholder="••••••••"
              :type="showPassword ? 'text' : 'password'"
              autocomplete="current-password"
              :aria-invalid="Boolean(passwordError)"
              class="w-full pl-10 pr-12 py-2.5 bg-surface-container-lowest border rounded-lg font-body-md text-body-md input-field transition-all"
              :class="passwordError ? 'border-error' : 'border-outline-variant'"
            >
            <button
              type="button"
              class="absolute right-3 text-on-surface-variant hover:text-primary transition-colors"
              :aria-label="showPassword ? 'Hide password' : 'Show password'"
              @click="showPassword = !showPassword"
            >
              <span class="material-symbols-outlined" style="font-size: 18px">{{ showPassword ? "visibility_off" : "visibility" }}</span>
            </button>
          </div>
          <p v-if="passwordError" class="font-body-sm text-body-sm text-error">{{ passwordError }}</p>
        </div>

        <div class="mt-2 space-y-4">
          <button
            type="submit"
            :disabled="loading"
            :aria-busy="loading"
            class="w-full py-3 bg-primary text-on-primary font-label-caps text-label-caps uppercase tracking-wider rounded-lg hover:bg-primary-container active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {{ loading ? "Signing In..." : "Sign In" }}
            <span v-if="loading" class="material-symbols-outlined animate-spin" style="font-size: 18px">progress_activity</span>
            <span v-else class="material-symbols-outlined" style="font-size: 18px">login</span>
          </button>
          <div class="flex items-center justify-center gap-2 py-2">
            <span class="font-body-sm text-body-sm text-on-surface-variant">Don't have an account?</span>
            <NuxtLink class="font-body-sm text-body-sm text-primary font-semibold hover:underline" to="/register">Create Account</NuxtLink>
          </div>
        </div>
      </form>
    </div>

    <div class="text-center space-y-4 mt-4">
      <div class="flex justify-center items-center gap-4 text-on-surface-variant">
        <NuxtLink class="font-body-sm text-body-sm hover:text-primary transition-colors" to="/docs">Documentation</NuxtLink>
        <span class="w-1 h-1 bg-outline-variant rounded-full" />
        <a class="font-body-sm text-body-sm hover:text-primary transition-colors" href="#">System Status</a>
        <span class="w-1 h-1 bg-outline-variant rounded-full" />
        <a class="font-body-sm text-body-sm hover:text-primary transition-colors" href="#">Privacy Policy</a>
      </div>
      <p class="font-label-caps text-label-caps text-on-surface-variant opacity-60">© 2026 ECQS ENTERPRISE. ALL RIGHTS RESERVED.</p>
    </div>
  </main>
</template>
