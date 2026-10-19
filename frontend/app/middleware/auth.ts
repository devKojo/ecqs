// Runs on the server too: the session is a cookie (see stores/auth.ts), so an
// unauthenticated request is redirected before any protected HTML is rendered.
export default defineNuxtRouteMiddleware((to) => {
  const auth = useAuthStore();
  if (!auth.isAuthenticated) {
    return navigateTo({ path: "/login", query: { redirect: to.fullPath } });
  }
});
