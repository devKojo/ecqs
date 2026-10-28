import { z } from "zod";

export const fetchSourceSchema = z.object({
  url: z.string().url(),
});

const MAX_CODE_LENGTH = 200_000;
const codeSchema = z
  .string()
  .min(1, "Source code can't be empty")
  .max(MAX_CODE_LENGTH, `Source code is too long. It is limited to ${MAX_CODE_LENGTH.toLocaleString("en-US")} characters per source.`);

const weightProfileIdSchema = z.string().uuid().optional();

export const staticAnalysisSchema = z.object({
  code: codeSchema,
  language: z.string().min(1),
  filename: z.string().min(1).optional(),
  weightProfileId: weightProfileIdSchema,
});

export const dynamicAnalysisSchema = z.object({
  code: codeSchema,
  language: z.string().min(1),
  filename: z.string().min(1).optional(),
});

export const refactorSnippetSchema = z.object({
  code: codeSchema,
  language: z.string().min(1),
  filename: z.string().min(1),
});

const comparisonSourceSchema = z.object({
  code: codeSchema,
  language: z.string().min(1),
  filename: z.string().min(1),
});

export const compareSnippetsSchema = z.object({
  sourceA: comparisonSourceSchema,
  sourceB: comparisonSourceSchema,
  weightProfileId: weightProfileIdSchema,
});

export type FetchSourceInput = z.infer<typeof fetchSourceSchema>;
export type StaticAnalysisInput = z.infer<typeof staticAnalysisSchema>;
export type DynamicAnalysisInput = z.infer<typeof dynamicAnalysisSchema>;
export type RefactorSnippetInput = z.infer<typeof refactorSnippetSchema>;
export type CompareSnippetsInput = z.infer<typeof compareSnippetsSchema>;
