import { z } from "zod";

export const updateUserSchema = z.object({
  email: z.string().email(),
});

export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export interface UserDTO {
  id: string;
  email: string;
  createdAt: Date;
}
