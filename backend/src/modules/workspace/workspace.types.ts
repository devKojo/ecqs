import { z } from "zod";

export const fetchSourceSchema = z.object({
  url: z.string().url(),
});

const MAX_CODE_LENGTH = 200_000;
// A NUL character means binary content, and Postgres cannot store it in the run's JSON, so a run containing one was
// analysed but silently never saved. Reject it up front instead.
const NUL = "\u0000";
const codeSchema = z
  .string()
  .min(1, "Source code can't be empty")
  .max(MAX_CODE_LENGTH, `Source code is too long. It is limited to ${MAX_CODE_LENGTH.toLocaleString("en-US")} characters per source.`)
  .refine((s) => !s.includes(NUL), "Source code can't contain NUL (\u0000) characters; this looks like a binary file.");

const filenameSchema = z
  .string()
  .min(1)
  .max(255, "Filename is too long (at most 255 characters)")
  .refine((s) => !s.includes(NUL), "Filename can't contain NUL (\u0000) characters.");

// Surrounding whitespace is never meaningful in a language key ("javascript " used to be reported as unsupported).
const languageSchema = z.string().trim().min(1);

const weightProfileIdSchema = z.string().uuid().optional();

export const staticAnalysisSchema = z.object({
  code: codeSchema,
  language: languageSchema,
  filename: filenameSchema.optional(),
  weightProfileId: weightProfileIdSchema,
});

export const dynamicAnalysisSchema = z.object({
  code: codeSchema,
  language: languageSchema,
  filename: filenameSchema.optional(),
});

export const refactorSnippetSchema = z.object({
  code: codeSchema,
  language: languageSchema,
  filename: filenameSchema,
});

const comparisonSourceSchema = z.object({
  code: codeSchema,
  language: languageSchema,
  filename: filenameSchema,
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
