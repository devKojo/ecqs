export type Theme = "light" | "dark";

const STORAGE_KEY = "ecqs-theme";

// Single source of truth for the app-wide theme. The actual <html class="dark">
// DOM attribute is owned exclusively by the reactive useHead() call in
// app.vue (bound to `theme` below) - this composable only manages the
// reactive value and its localStorage persistence. Do NOT mutate
// document.documentElement.classList directly anywhere: unhead merges class
// lists across every active useHead() source rather than letting a direct
// DOM write win, so a manual mutation here would just get overwritten on the
// next client-side navigation (this bit us once already).
export function useTheme() {
  const theme = useState<Theme>("app-theme", () => "dark");

  function apply(value: Theme) {
    theme.value = value;
    if (import.meta.client) {
      try {
        localStorage.setItem(STORAGE_KEY, value);
      } catch {
        // localStorage unavailable (private browsing, etc.) - theme just won't persist
      }
    }
  }

  function init() {
    if (!import.meta.client) return;
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(STORAGE_KEY);
    } catch {
      stored = null;
    }
    theme.value = stored === "light" ? "light" : "dark";
  }

  function toggle() {
    apply(theme.value === "dark" ? "light" : "dark");
  }

  return { theme, init, toggle, apply };
}
