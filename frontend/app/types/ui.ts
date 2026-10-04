export interface SelectOption<T = string | number | boolean | null> {
  value: T;
  label: string;
  // Secondary line under the label (e.g. a profile's description).
  hint?: string;
  disabled?: boolean;
}

export type ToastTone = "info" | "success" | "error";

export interface Toast {
  id: number;
  message: string;
  tone: ToastTone;
  actionLabel?: string;
  onAction?: () => void;
}
