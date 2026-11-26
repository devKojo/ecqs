// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  compatibilityDate: "2025-07-15",
  devtools: { enabled: true },
  // Explicit IPv4 host: on Windows Nuxt otherwise binds [::1] only, so http://127.0.0.1:3002 (curl, scripts) is refused.
  // Browsers still reach http://localhost:3002 by falling back from ::1 to 127.0.0.1.
  devServer: { port: 3002, host: "127.0.0.1" },
  modules: ["@pinia/nuxt", "@nuxt/eslint", "@nuxtjs/tailwindcss"],
  css: ["~/assets/css/main.css"],
  app: {
    head: {
      // The <html class> itself is NOT set here: it's owned exclusively by the
      // reactive useHead() call in app.vue, driven by useTheme(). unhead merges
      // class lists across every active useHead() source rather than having the
      // most specific one win, so a second, static "dark" entry declared here
      // would keep re-appearing on every client-side navigation even after the
      // user switched to light mode.
      link: [
        {
          rel: "stylesheet",
          href: "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap",
        },
        {
          rel: "stylesheet",
          href: "https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:wght,FILL@100..700,0..1&display=swap",
        },
      ],
      script: [
        {
          key: "theme-init",
          // Runs before hydration so a returning user who chose light mode doesn't
          // see a flash of the dark default first.
          innerHTML: "(function(){try{if(localStorage.getItem('ecqs-theme')==='light'){document.documentElement.classList.remove('dark');}}catch(e){}})();",
        },
      ],
    },
  },
  runtimeConfig: {
    public: {
      apiBase: process.env.NUXT_PUBLIC_API_BASE || "http://localhost:3000/api",
    },
  },
  routeRules: {
    "/": { redirect: "/dashboard" },
  },
  typescript: { strict: true },
});
