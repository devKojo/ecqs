import { z } from "zod";

export const createProjectSchema = z.object({
  name: z.string().min(1),
  ownerId: z.string().uuid(),
});

export const updateProjectSchema = z.object({
  name: z.string().min(1),
});

export type CreateProjectInput = z.infer<typeof createProjectSchema>;
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;

export interface ProjectDTO {
  id: string;
  name: string;
  ownerId: string;
  createdAt: Date;
}
