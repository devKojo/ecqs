<script setup lang="ts">
import type { NuxtError } from "#app";

const props = defineProps<{ error: NuxtError }>();

// Never show the framework's own text ("Page not found: /x", stack traces, raw status lines): every status maps to
// a sentence a user can act on.
const COPY: Record<number, { title: string; message: string; icon: string }> = {
  400: { title: "That request wasn't valid", message: "Something in the request was off. Please go back and try again.", icon: "report" },
  401: { title: "Please sign in", message: "Your session has ended or you haven't signed in yet. Sign in to continue.", icon: "lock" },
  403: { title: "You don't have access to this", message: "Your account doesn't have permission to view this page.", icon: "block" },
  404: { title: "We couldn't find that page", message: "The page may have moved or been deleted, or the address may have a typo.", icon: "search_off" },
  408: { title: "That took too long", message: "The request timed out. Check your connection and try again.", icon: "schedule" },
  429: { title: "Slow down a little", message: "You're doing that too quickly. Please wait a moment and try again.", icon: "hourglass_top" },
  500: { title: "Something went wrong on our side", message: "We hit an unexpected problem. Please try again in a moment.", icon: "error" },
  503: { title: "Temporarily unavailable", message: "This service is briefly unavailable. Please try again shortly.", icon: "cloud_off" },
};

const status = computed(() => props.error?.statusCode ?? 500);
const copy = computed(() => COPY[status.value] ?? (status.value >= 500 ? COPY[500]! : { title: "Something went wrong", message: "Please go back and try again.", icon: "error" }));
const needsSignIn = computed(() => status.value === 401);

useHead({ title: computed(() => `${copy.value.title} | ECQS`) });

function leave() {
  return clearError({ redirect: needsSignIn.value ? "/login" : "/dashboard" });
}
</script>

<template>
  <div class="min-h-screen bg-background text-on-background flex items-center justify-center px-4">
    <main class="w-full max-w-md rounded-xl border border-outline-variant bg-surface-container p-8 text-center space-y-4" role="alert">
      <span class="material-symbols-outlined text-[44px] text-on-surface-variant">{{ copy.icon }}</span>
      <p class="text-label-caps font-label-caps text-on-surface-variant uppercase tracking-wider">Error {{ status }}</p>
      <h1 class="font-headline-md text-headline-md text-on-surface">{{ copy.title }}</h1>
      <p class="text-body-sm text-on-surface-variant">{{ copy.message }}</p>
      <div class="flex flex-wrap justify-center gap-3 pt-2">
        <button type="button" class="rounded-lg bg-primary px-4 py-2 text-body-sm font-medium text-on-primary hover:bg-primary-container" @click="leave">
          {{ needsSignIn ? "Go to sign in" : "Back to dashboard" }}
        </button>
        <button v-if="status >= 500 || status === 408 || status === 503" type="button" class="rounded-lg border border-outline-variant px-4 py-2 text-body-sm font-medium text-on-surface hover:bg-surface-container-high" @click="clearError({ redirect: $route.fullPath })">
          Try again
        </button>
      </div>
    </main>
  </div>
</template>
