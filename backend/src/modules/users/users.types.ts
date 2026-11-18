import { z } from "zod";
import { FULL_NAME_PATTERN } from "@modules/auth/auth.types";

// Either field may be sent on its own; at least one is required.
export const updateUserSchema = z
  .object({
    email: z.string().trim().toLowerCase().email("Enter a valid email address").optional(),
    fullName: z
      .string()
      .trim()
      .min(1, "Full name is required")
      .max(100)
      .regex(FULL_NAME_PATTERN, "Full name may contain alphabetic characters only")
      .optional(),
  })
  .refine((v) => v.email !== undefined || v.fullName !== undefined, { message: "Provide an email or a full name to update" });

export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export interface UserDTO {
  id: string;
  email: string;
  fullName: string;
  createdAt: Date;
}
