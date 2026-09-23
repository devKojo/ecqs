import { ChatGroq } from "@langchain/groq";
import { z } from "zod";

const DEFAULT_MODEL = "openai/gpt-oss-120b";

const reviewSchema = z.object({
  score: z.number().min(0).max(100).describe("Overall code quality score from 0-100"),
  summary: z.string().describe("One or two sentence summary of the code quality"),
  strengths: z.array(z.string()).describe("Specific strengths observed in the code"),
  concerns: z.array(z.string()).describe("Specific quality, maintainability, or safety concerns"),
});

export type CodeReview = z.infer<typeof reviewSchema>;

// Groq's on-demand tier for this model has a very low tokens-per-minute
// budget (observed failure: an 8000 TPM cap, one request alone measured at
// 9332 tokens). Nothing upstream bounds a Workspace snippet's size - the
// paste-code textarea has no length limit, and a fetched source file can be
// up to 300KB (safe-fetch.ts's MAX_CONTENT_LENGTH) - so two ordinary-sized
// files sent verbatim can trivially blow the per-minute budget in one
// request. Truncated rather than rejected outright: a comparison/refactor
// on the first N characters of an oversized file is still useful, and this
// API fails a too-large request completely with no partial response.
const MAX_AI_SNIPPET_CHARS = 6_000;

function truncateForAi(code: string): string {
  return code.length > MAX_AI_SNIPPET_CHARS ? `${code.slice(0, MAX_AI_SNIPPET_CHARS)}\n...[truncated]` : code;
}

let client: ChatGroq | null = null;

function getClient(): ChatGroq {
  if (!client) {
    const apiKey = process.env.LLM_API_KEY;
    if (!apiKey) throw new Error("LLM_API_KEY is not configured");

    client = new ChatGroq({
      apiKey,
      model: process.env.LLM_MODEL || DEFAULT_MODEL,
    });
  }
  return client;
}

const refactorSchema = z.object({
  file: z.string().describe("The file path (relative to repo root) this refactor applies to"),
  explanation: z.string().describe("What is wrong and why this change fixes it"),
  before: z.string().describe("The exact original code snippet being replaced, verbatim from the sample"),
  after: z.string().describe("The proposed replacement code snippet"),
});

export type RefactorSuggestion = z.infer<typeof refactorSchema>;

const REFACTOR_SYSTEM_PROMPT = `You are a senior software engineer proposing a concrete, minimal code fix as part \
of the Enterprise Code Quality Signal (ECQS) platform. You will be shown a bounded sample of files from a \
submitted repository and a specific concern raised by an earlier review. Propose ONE focused fix for that \
concern: quote the exact offending snippet as "before" (verbatim from the sample, including its file), and give \
a corrected "after" snippet. Keep the change minimal and directly tied to the stated concern - do not rewrite \
unrelated code.`;

export async function suggestRefactor(sourceSample: string, sourceUrl: string, concern: string): Promise<RefactorSuggestion> {
  const model = getClient().withStructuredOutput(refactorSchema);

  return model.invoke([
    { role: "system", content: REFACTOR_SYSTEM_PROMPT },
    {
      role: "user",
      content: `Repository: ${sourceUrl}\n\nConcern to fix: ${concern}\n\nSampled files:\n\n${sourceSample}`,
    },
  ]);
}

const snippetRefactorSchema = z.object({
  issue: z.string().describe("The single most important issue found in this snippet"),
  explanation: z.string().describe("Why this is a problem and why the fix addresses it"),
  before: z.string().describe("The exact original snippet (or the relevant part of it) being replaced"),
  after: z.string().describe("The proposed replacement code"),
});

export type SnippetRefactorSuggestion = z.infer<typeof snippetRefactorSchema>;

const SNIPPET_REFACTOR_SYSTEM_PROMPT = `You are a senior software engineer reviewing a single pasted code snippet \
as part of the Enterprise Code Quality Signal (ECQS) platform. Identify the single most important issue in the \
snippet (a bug, a security problem, or a significant readability/maintainability problem) and propose ONE focused \
fix. Quote the exact offending part as "before" and give a corrected "after". Keep the change minimal.`;

export async function refactorSnippet(code: string, language: string, filename: string): Promise<SnippetRefactorSuggestion> {
  const model = getClient().withStructuredOutput(snippetRefactorSchema);

  return model.invoke([
    { role: "system", content: SNIPPET_REFACTOR_SYSTEM_PROMPT },
    {
      role: "user",
      content: `File: ${filename}\nLanguage: ${language}\n\n${truncateForAi(code)}`,
    },
  ]);
}

const comparisonSchema = z.object({
  winner: z.enum(["A", "B", "tie"]).describe("Which source is higher quality overall, or tie"),
  summary: z.string().describe("One or two sentence summary of the comparison"),
  differences: z.array(z.string()).describe("Specific, concrete differences between the two sources"),
});

export type SnippetComparison = z.infer<typeof comparisonSchema>;

const COMPARISON_SYSTEM_PROMPT = `You are a senior software engineer performing a pairwise code comparison as part \
of the Enterprise Code Quality Signal (ECQS) platform. You will be shown two code sources, A and B. Judge them on \
readability, maintainability, structure, and correctness/safety, then decide which is higher quality overall (or \
"tie" if genuinely comparable). Be specific about concrete differences - cite exact lines or patterns rather than \
vague generalities.`;

interface ComparisonSource {
  filename: string;
  language: string;
  code: string;
}

export async function compareSnippets(sourceA: ComparisonSource, sourceB: ComparisonSource): Promise<SnippetComparison> {
  const model = getClient().withStructuredOutput(comparisonSchema);

  return model.invoke([
    { role: "system", content: COMPARISON_SYSTEM_PROMPT },
    {
      role: "user",
      content: `Source A (${sourceA.filename}, ${sourceA.language}):\n${truncateForAi(sourceA.code)}\n\nSource B (${sourceB.filename}, ${sourceB.language}):\n${truncateForAi(sourceB.code)}`,
    },
  ]);
}

const architectureAntiPatternSchema = z.object({
  type: z.enum(["GOD_CLASS", "FAT_CONTROLLER", "ANEMIC_DOMAIN_MODEL", "SERVICE_SPRAWL", "SHOTGUN_SURGERY_RISK", "SRP_VIOLATION", "OTHER"]),
  description: z.string().describe("What was observed and why it qualifies as this anti-pattern"),
  severity: z.enum(["LOW", "MEDIUM", "HIGH"]),
});

const architectureAssessmentSchema = z.object({
  antiPatterns: z.array(architectureAntiPatternSchema),
  confidence: z.number().min(0).max(1).describe("Overall confidence in this assessment"),
});

export type ArchitectureAssessment = z.infer<typeof architectureAssessmentSchema>;

// Merges the general code review and the architectural anti-pattern review
// (spec §7) into a single structured-output call on the same source sample.
// They used to be two sequential LLM calls sending the identical ~60KB
// sample twice; one call with two top-level fields in the schema halves the
// prompt tokens and round-trips per submission for the same information.
const reviewWithArchitectureSchema = reviewSchema.extend({
  architecture: architectureAssessmentSchema.describe(
    "Architectural anti-pattern assessment, evaluated independently of the quality score/summary/strengths/concerns above"
  ),
});

export type CodeReviewWithArchitecture = z.infer<typeof reviewWithArchitectureSchema>;

const REVIEW_WITH_ARCHITECTURE_SYSTEM_PROMPT = `You are a senior software engineer and architect performing an \
automated code review as part of the Enterprise Code Quality Signal (ECQS) platform. You will be shown a bounded \
sample of files from a submitted repository (READMEs, package manifests, and source files, each truncated). \
Produce two independent assessments of the same sample:

1. Quality review: judge the code on readability, maintainability, structure, and any obvious correctness or \
safety concerns. Be specific and cite file names where relevant. If the sample is too sparse to judge \
confidently, say so in the summary and score conservatively.

2. Architectural review: identify any of the following architectural anti-patterns, which require semantic \
understanding of intent rather than simple threshold checks: God Class, Fat Controller, Anemic Domain Model, \
Service Sprawl, Shotgun Surgery Risk, or a general Single Responsibility Principle violation. Only report an \
anti-pattern when you have concrete evidence from the sample (name the file/class). If the sample shows no \
anti-patterns, return an empty list rather than inventing one. Rate your overall confidence honestly - a sparse \
sample warrants low confidence.`;

export async function reviewCodeWithArchitecture(sourceSample: string, sourceUrl: string): Promise<CodeReviewWithArchitecture> {
  const model = getClient().withStructuredOutput(reviewWithArchitectureSchema);

  return model.invoke([
    { role: "system", content: REVIEW_WITH_ARCHITECTURE_SYSTEM_PROMPT },
    {
      role: "user",
      content: `Repository: ${sourceUrl}\n\nSampled files:\n\n${sourceSample}`,
    },
  ]);
}
