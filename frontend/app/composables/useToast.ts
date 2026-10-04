import type { Toast, ToastTone } from "~/types/ui";

interface ToastOptions {
  tone?: ToastTone;
  actionLabel?: string;
  onAction?: () => void;
  // ms before it dismisses itself; 0 keeps it until dismissed.
  duration?: number;
}

const DEFAULT_DURATION_MS = 5000;
let nextId = 1;
const timers = new Map<number, ReturnType<typeof setTimeout>>();

// App-wide notifications, rendered by <AppToaster> (mounted once in the app
// layout). Replaces one-off inline banners such as the history "Undo" toast.
export function useToast() {
  const toasts = useState<Toast[]>("toasts", () => []);

  function dismiss(id: number) {
    const timer = timers.get(id);
    if (timer) clearTimeout(timer);
    timers.delete(id);
    toasts.value = toasts.value.filter((t) => t.id !== id);
  }

  function push(message: string, options: ToastOptions = {}): number {
    const id = nextId++;
    toasts.value = [...toasts.value, { id, message, tone: options.tone ?? "info", actionLabel: options.actionLabel, onAction: options.onAction }];
    const duration = options.duration ?? DEFAULT_DURATION_MS;
    if (import.meta.client && duration > 0) timers.set(id, setTimeout(() => dismiss(id), duration));
    return id;
  }

  return { toasts, push, dismiss };
}
