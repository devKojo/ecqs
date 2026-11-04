import type { TraceMode } from "~/types/trace";

const STORAGE_KEY = "ecqs.traceMode";

// The Report | Trace choice (traceability UI spec 2). Report is the default; the choice is remembered per user in this
// browser and `?view=trace` links straight to Trace. The link wins over the remembered choice for that visit only.
export function useTraceMode() {
  const mode = useState<TraceMode>("traceMode", () => "report");
  const route = useRoute();

  function restore() {
    if (import.meta.server) return;
    if (route.query.view === "trace") {
      mode.value = "trace";
      return;
    }
    try {
      if (localStorage.getItem(STORAGE_KEY) === "trace") mode.value = "trace";
    } catch {
      // storage unavailable: Report stays the default
    }
  }

  function set(next: TraceMode) {
    mode.value = next;
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // not persisted; the choice still holds for this session
    }
    // Keep the address in step so the view can be linked, without adding a history entry.
    const query = { ...route.query };
    if (next === "trace") query.view = "trace";
    else delete query.view;
    navigateTo({ path: route.path, query }, { replace: true });
  }

  const toggle = () => set(mode.value === "trace" ? "report" : "trace");

  return { mode, set, toggle, restore };
}
