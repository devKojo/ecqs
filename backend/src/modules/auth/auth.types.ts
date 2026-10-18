import { z } from "zod";

// Letters only, with single spaces between name parts.
export const FULL_NAME_PATTERN = /^[A-Za-z]+(?: [A-Za-z]+)*$/;

export const registerSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(1, "Full name is required")
    .max(100)
    .regex(FULL_NAME_PATTERN, "Full name may contain alphabetic characters only"),
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .regex(/[A-Z]/, "Password must include an uppercase letter")
    .regex(/[a-z]/, "Password must include a lowercase letter")
    .regex(/[^A-Za-z0-9]/, "Password must include a special character"),
});

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address"),
  password: z.string().min(1, "Password is required"),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;

export interface UserDTO {
  id: string;
  email: string;
  fullName: string;
  createdAt: Date;
}

export interface AuthResultDTO {
  user: UserDTO;
  token: string;
}

export interface TokenPayload {
  sub: string;
  email: string;
}
