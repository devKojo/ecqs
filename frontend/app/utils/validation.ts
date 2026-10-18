// Mirrors backend/src/modules/auth/auth.types.ts - keep the two in sync.
export const FULL_NAME_PATTERN = /^[A-Za-z]+(?: [A-Za-z]+)*$/;

export function validateFullName(value: string): string | null {
  const name = value.trim();
  if (!name) return "Full name is required";
  if (/ {2,}/.test(name)) return "Use a single space between name parts";
  if (!FULL_NAME_PATTERN.test(name)) return "Full name may contain alphabetic characters only";
  return null;
}

// Basic shape check only (the server is the authority); catches "name@" / "name.com".
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateEmail(value: string): string | null {
  const email = value.trim();
  if (!email) return "Email is required";
  if (!EMAIL_PATTERN.test(email)) return "Enter a valid email address, e.g. name@company.com";
  return null;
}

// The `redirect` query param is attacker-controllable: only follow in-app paths, never
// absolute or protocol-relative URLs (//evil.com).
export function safeRedirect(value: unknown, fallback = "/dashboard"): string {
  if (typeof value !== "string" || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  return value;
}

export interface PasswordRule {
  label: string;
  met: boolean;
}

export function passwordRules(value: string): PasswordRule[] {
  return [
    { label: "At least 8 characters", met: value.length >= 8 },
    { label: "One uppercase letter", met: /[A-Z]/.test(value) },
    { label: "One lowercase letter", met: /[a-z]/.test(value) },
    { label: "One special character", met: /[^A-Za-z0-9]/.test(value) },
  ];
}
