<script setup lang="ts">
definePageMeta({ middleware: "guest" });
useHead({ title: "Sign Up | ECQS" });

const auth = useAuthStore();
const route = useRoute();

const fullName = ref("");
const email = ref("");
const password = ref("");
const confirmPassword = ref("");
const agreedToTerms = ref(false);
const showPassword = ref(false);
const loading = ref(false);
const error = ref("");

const rules = computed(() => passwordRules(password.value));
const strengthScore = computed(() => rules.value.filter((r) => r.met).length);
const submitted = ref(false);
// Field errors appear inline under the field once it has been typed in or the form has been submitted - an empty
// name or a malformed email is explained where it happens, not in a generic banner.
const fullNameError = computed(() => (submitted.value || fullName.value ? validateFullName(fullName.value) : null));
const emailError = computed(() => (submitted.value || email.value ? validateEmail(email.value) : null));

const strengthLabels = ["Weak", "Fair", "Good", "Strong"];
const strengthBarColors = ["bg-error", "bg-tertiary", "bg-primary", "bg-primary"];
const strengthTextColors = ["text-error", "text-tertiary", "text-primary", "text-primary"];

async function onSubmit() {
  error.value = "";

  if (loading.value) return; // no double submit
  submitted.value = true;
  if (validateFullName(fullName.value) || validateEmail(email.value)) {
    await nextTick();
    document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    return;
  }
  const unmet = rules.value.find((r) => !r.met);
  if (unmet) {
    error.value = `Password is too weak: it needs ${unmet.label.charAt(0).toLowerCase()}${unmet.label.slice(1)}.`;
    return;
  }
  if (password.value !== confirmPassword.value) {
    error.value = "Passwords do not match";
    return;
  }
  if (!agreedToTerms.value) {
    error.value = "You must agree to the Terms of Service and Privacy Policy";
    return;
  }

  loading.value = true;
  try {
    await auth.register(fullName.value.trim(), email.value.trim(), password.value);
    await navigateTo(safeRedirect(route.query.redirect));
  } catch (err) {
    error.value = err instanceof Error ? err.message : "Account creation failed. Please try again.";
  } finally {
    loading.value = false;
  }
}
</script>

<template>
  <div class="flex flex-col min-h-screen">
    <ThemeToggleButton class="fixed top-4 right-4 z-20" />
    <main class="flex-grow flex items-center justify-center p-container-padding relative overflow-hidden">
      <div class="absolute inset-0 z-0 pointer-events-none overflow-hidden">
        <div class="absolute top-[-10%] right-[-5%] w-[400px] h-[400px] bg-primary/5 rounded-full blur-3xl" />
        <div class="absolute bottom-[-10%] left-[-5%] w-[400px] h-[400px] bg-secondary/5 rounded-full blur-3xl" />
      </div>

      <section class="relative z-10 w-full max-w-[480px] bg-surface-container-lowest border border-outline-variant rounded-xl shadow-sm p-8 md:p-10">
        <div class="flex flex-col gap-6">
          <div class="flex flex-col items-center gap-2 mb-2">
            <div class="w-12 h-12 bg-primary rounded-lg flex items-center justify-center text-on-primary">
              <span class="material-symbols-outlined" style="font-variation-settings: 'FILL' 1">terminal</span>
            </div>
            <h1 class="font-display text-display text-on-surface text-center">Create your ECQS Account</h1>
            <p class="font-body-md text-body-md text-on-surface-variant text-center">Join the enterprise code quality ecosystem.</p>
          </div>

          <form class="flex flex-col gap-5" novalidate @submit.prevent="onSubmit">
            <div v-if="error" role="alert" class="text-body-sm text-error bg-error-container/20 border border-error rounded-lg px-3 py-2">
              {{ error }}
            </div>

            <div class="flex flex-col gap-1.5">
              <label class="font-label-caps text-label-caps text-on-surface-variant" for="full_name">Full Name</label>
              <div class="relative">
                <span class="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant text-[20px]">person</span>
                <input
                  id="full_name"
                  v-model="fullName"
                  name="full_name"
                  placeholder="Enter your full name"
                  type="text"
                  autocomplete="name"
                  :aria-invalid="Boolean(fullNameError)"
                  class="w-full pl-10 pr-4 py-2.5 bg-surface border rounded-lg font-body-md text-body-md focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all"
                  :class="fullNameError ? 'border-error' : 'border-outline-variant'"
                >
              </div>
              <p v-if="fullNameError" class="font-body-sm text-body-sm text-error">{{ fullNameError }}</p>
            </div>

            <div class="flex flex-col gap-1.5">
              <label class="font-label-caps text-label-caps text-on-surface-variant" for="email">Email Address</label>
              <div class="relative">
                <span class="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant text-[20px]">mail</span>
                <input
                  id="email"
                  v-model="email"
                  name="email"
                  placeholder="name@company.com"
                  type="email"
                  autocomplete="email"
                  :aria-invalid="Boolean(emailError)"
                  class="w-full pl-10 pr-4 py-2.5 bg-surface border rounded-lg font-body-md text-body-md focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all"
                  :class="emailError ? 'border-error' : 'border-outline-variant'"
                >
              </div>
              <p v-if="emailError" class="font-body-sm text-body-sm text-error">{{ emailError }}</p>
            </div>

            <div class="flex flex-col gap-1.5">
              <label class="font-label-caps text-label-caps text-on-surface-variant" for="password">Password</label>
              <div class="relative">
                <span class="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant text-[20px]">lock</span>
                <input
                  id="password"
                  v-model="password"
                  name="password"
                  placeholder="••••••••"
                  autocomplete="new-password"
                  :type="showPassword ? 'text' : 'password'"
                  class="w-full pl-10 pr-10 py-2.5 bg-surface border border-outline-variant rounded-lg font-body-md text-body-md focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all"
                >
                <button
                  type="button"
                  class="absolute right-3 top-1/2 -translate-y-1/2 text-on-surface-variant hover:text-primary transition-colors"
                  :aria-label="showPassword ? 'Hide password' : 'Show password'"
                  @click="showPassword = !showPassword"
                >
                  <span class="material-symbols-outlined text-[20px]">{{ showPassword ? "visibility_off" : "visibility" }}</span>
                </button>
              </div>
              <div class="mt-2 space-y-2">
                <div class="flex gap-1">
                  <div
                    v-for="i in 4"
                    :key="i"
                    class="h-1 rounded-full flex-1"
                    :class="i <= strengthScore ? strengthBarColors[strengthScore - 1] : 'bg-surface-container-highest'"
                  />
                </div>
                <div class="flex justify-between items-center">
                  <span class="font-body-sm text-body-sm text-on-surface-variant">Password strength</span>
                  <span
                    class="font-label-caps text-label-caps"
                    :class="password.length === 0 ? 'text-outline' : strengthTextColors[strengthScore - 1]"
                  >
                    {{ password.length === 0 || strengthScore === 0 ? "Weak" : strengthLabels[strengthScore - 1] }}
                  </span>
                </div>
                <ul class="grid grid-cols-2 gap-x-3 gap-y-1">
                  <li
                    v-for="rule in rules"
                    :key="rule.label"
                    class="flex items-center gap-1.5 font-body-sm text-body-sm"
                    :class="rule.met ? 'text-primary' : 'text-on-surface-variant'"
                  >
                    <span class="material-symbols-outlined text-[16px]">{{ rule.met ? "check_circle" : "radio_button_unchecked" }}</span>
                    {{ rule.label }}
                  </li>
                </ul>
              </div>
            </div>

            <div class="flex flex-col gap-1.5">
              <label class="font-label-caps text-label-caps text-on-surface-variant" for="confirm_password">Confirm Password</label>
              <div class="relative">
                <span class="material-symbols-outlined absolute left-3 top-1/2 -translate-y-1/2 text-on-surface-variant text-[20px]">lock_reset</span>
                <input
                  id="confirm_password"
                  v-model="confirmPassword"
                  name="confirm_password"
                  placeholder="••••••••"
                  autocomplete="new-password"
                  :type="showPassword ? 'text' : 'password'"
                  class="w-full pl-10 pr-4 py-2.5 bg-surface border border-outline-variant rounded-lg font-body-md text-body-md focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition-all"
                >
              </div>
            </div>

            <div class="flex items-start gap-3 mt-1">
              <input id="terms" v-model="agreedToTerms" type="checkbox" class="mt-1 rounded border-outline-variant text-primary focus:ring-primary h-4 w-4">
              <label class="font-body-sm text-body-sm text-on-surface-variant" for="terms">
                I agree to the <a class="text-primary hover:underline" href="#">Terms of Service</a> and <a class="text-primary hover:underline" href="#">Privacy Policy</a>.
              </label>
            </div>

            <button
              type="submit"
              :disabled="loading"
              class="mt-4 w-full bg-primary text-on-primary py-3 rounded-lg font-headline-md text-body-md flex items-center justify-center gap-2 hover:bg-primary-container transition-all active:scale-[0.98] disabled:opacity-60"
            >
              {{ loading ? "Creating..." : "Create Account" }}
              <span v-if="loading" class="material-symbols-outlined animate-spin">progress_activity</span>
              <span v-else class="material-symbols-outlined">arrow_forward</span>
            </button>
            <div class="mt-2 text-center">
              <p class="font-body-md text-body-md text-on-surface-variant">
                Already have an account?
                <NuxtLink class="text-primary font-bold hover:underline" to="/login">Sign In</NuxtLink>
              </p>
            </div>
          </form>
        </div>
      </section>
    </main>

    <footer class="w-full py-4 px-container-padding flex flex-col md:flex-row justify-between items-center bg-surface-container-lowest border-t border-outline-variant">
      <span class="font-body-sm text-body-sm text-on-surface-variant mb-2 md:mb-0">© 2026 ECQS Enterprise. All rights reserved.</span>
      <div class="flex gap-6">
        <NuxtLink class="font-body-sm text-body-sm text-on-surface-variant hover:text-primary transition-colors" to="/docs">Documentation</NuxtLink>
        <a class="font-body-sm text-body-sm text-on-surface-variant hover:text-primary transition-colors" href="#">Privacy Policy</a>
        <a class="font-body-sm text-body-sm text-on-surface-variant hover:text-primary transition-colors" href="#">Terms of Service</a>
      </div>
    </footer>
  </div>
</template>
