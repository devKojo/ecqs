// Runs before routing on the server and the client: the session is verified with the API (see the auth store's
// restore) so route middleware only ever sees a verified user, never a cookie's say-so.
export default defineNuxtPlugin(async () => {
  const auth = useAuthStore();
  // The server already verified the session and shipped it in the page payload; don't verify it twice.
  if (import.meta.client && auth.isAuthenticated) return;
  await auth.restore();
});
