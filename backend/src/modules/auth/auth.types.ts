import { z } from "zod";

export const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;

export interface UserDTO {
  id: string;
  email: string;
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
