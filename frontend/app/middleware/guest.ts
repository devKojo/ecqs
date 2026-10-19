// Signed-in users have no business on /login or /register: send them on to the app
// (or to the page they were originally heading for).
export default defineNuxtRouteMiddleware((to) => {
  const auth = useAuthStore();
  if (auth.isAuthenticated) {
    return navigateTo(safeRedirect(to.query.redirect));
  }
});
