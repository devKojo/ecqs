import { z } from "zod";

export const createSubmissionSchema = z.object({
  projectId: z.string().uuid(),
  sourceUrl: z.string().url(),
});

export type CreateSubmissionInput = z.infer<typeof createSubmissionSchema>;

export interface SubmissionDTO {
  id: string;
  projectId: string;
  sourceUrl: string;
  createdAt: Date;
  analysisId: string | null;
  status: string | null;
}
