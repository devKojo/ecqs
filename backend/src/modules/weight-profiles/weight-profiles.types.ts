import { z } from "zod";

const weightsSchema = z
  .object({
    ms: z.number().min(0).max(1),
    ais: z.number().min(0).max(1),
    ss: z.number().min(0).max(1),
    ts: z.number().min(0).max(1),
    ds: z.number().min(0).max(1),
    ps: z.number().min(0).max(1),
  })
  .refine((w) => Math.abs(w.ms + w.ais + w.ss + w.ts + w.ds + w.ps - 1) < 0.01, {
    message: "weights must sum to 1.0",
  });

export const createWeightProfileSchema = z.object({
  name: z.string().min(1).max(100),
  description: z.string().max(500).optional(),
  weights: weightsSchema,
});

export const updateWeightProfileSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  description: z.string().max(500).optional(),
  weights: weightsSchema.optional(),
});

export type CreateWeightProfileInput = z.infer<typeof createWeightProfileSchema>;
export type UpdateWeightProfileInput = z.infer<typeof updateWeightProfileSchema>;
export type WeightMap = z.infer<typeof weightsSchema>;

export interface WeightProfileDTO {
  id: string;
  name: string;
  description: string | null;
  weights: WeightMap;
  isDefault: boolean;
  createdAt: string;
}
