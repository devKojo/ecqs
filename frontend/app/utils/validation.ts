// Mirrors backend/src/modules/auth/auth.types.ts - keep the two in sync.
export const FULL_NAME_PATTERN = /^[A-Za-z]+(?: [A-Za-z]+)*$/;

export function validateFullName(value: string): string | null {
  const name = value.trim();
  if (!name) return "Full name is required";
  if (!FULL_NAME_PATTERN.test(name)) return "Full name may contain alphabetic characters only";
  return null;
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
