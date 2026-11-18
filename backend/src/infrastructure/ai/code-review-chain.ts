import { ChatGroq } from "@langchain/groq";
import { z } from "zod";

const DEFAULT_MODEL = "openai/gpt-oss-120b";
// The model every snippet call uses; the Trace records it.
export const llmModelName = (): string => process.env.LLM_MODEL || DEFAULT_MODEL;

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
export const MAX_AI_SNIPPET_CHARS = 6_000;

// Raw control characters (other than tab, newline and carriage return) in the prompt make the model copy them into its JSON
// answer, which is then invalid JSON and fails the whole request (a deterministic 502 for any source containing one).
// They are sent as visible \uXXXX escapes instead.
export function escapeControlChars(code: string): string {
  // The control characters in the pattern are the whole point.
  // eslint-disable-next-line no-control-regex
  return code.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

function truncateForAi(code: string): string {
  return escapeControlChars(code.length > MAX_AI_SNIPPET_CHARS ? `${code.slice(0, MAX_AI_SNIPPET_CHARS)}\n...[truncated]` : code);
}

// The AI provider could not produce a usable answer (not configured, rate limited, timed out, or returned
// something that doesn't match the expected shape). Carries a user-safe message; the cause is only logged.
export class AiUnavailableError extends Error {
  constructor() {
    super("The AI service couldn't complete this request right now. Nothing was changed - please try again in a moment.");
  }
}

// Runs one AI call so any failure surfaces as a single friendly error and never as a partial result: callers only
// ever see a fully-validated answer or an AiUnavailableError.
async function guardAi<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (err) {
    console.error("AI request failed", err);
    throw new AiUnavailableError();
  }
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

const allRefactorsSchema = z.object({
  suggestions: z
    .array(refactorSchema.extend({ concern: z.string().describe("The listed concern, verbatim, that this fix addresses") }))
    .describe("One fix per listed concern that can be tied to code in the sample"),
});

export type RepoRefactorSuggestion = z.infer<typeof allRefactorsSchema>["suggestions"][number];

const ALL_REFACTORS_SYSTEM_PROMPT = `You are a senior software engineer proposing concrete, minimal code fixes as part of the Enterprise Code Quality Signal (ECQS) platform. You will be shown a bounded sample of files from a submitted repository and the full list of concerns raised by an earlier review. Address EVERY listed concern in this single response: for each one, quote the exact offending snippet as "before" (verbatim from the sample, including its file) and give a corrected "after" snippet. Keep each change minimal and directly tied to its concern. If a concern cannot be tied to any code in the sample, omit it rather than inventing a fix.`;

// One call that covers all of an analysis's concerns, so the user reviews every fix
// together instead of requesting them one concern at a time.
export async function suggestRefactorsForConcerns(sourceSample: string, sourceUrl: string, concerns: string[]): Promise<RepoRefactorSuggestion[]> {
  const model = getClient().withStructuredOutput(allRefactorsSchema);

  const result = await model.invoke([
    { role: "system", content: ALL_REFACTORS_SYSTEM_PROMPT },
    {
      role: "user",
      content: `Repository: ${sourceUrl}\n\nConcerns to fix:\n${concerns.map((c, i) => `${i + 1}. ${c}`).join("\n")}\n\nSampled files:\n\n${sourceSample}`,
    },
  ]);
  return result.suggestions;
}

export const MAX_SNIPPET_SUGGESTIONS = 10;

const snippetSuggestionSchema = z.object({
  issue: z.string().describe("Short title of the issue (a bug, security problem, or maintainability problem)"),
  severity: z.enum(["LOW", "MEDIUM", "HIGH"]).describe("How serious the issue is"),
  explanation: z.string().describe("Why this is a problem and why the fix addresses it"),
  before: z.string().describe("The exact original snippet (or the relevant part of it) being replaced, verbatim"),
  after: z.string().describe("The proposed replacement code"),
});

const snippetRefactorSchema = z.object({
  suggestions: z
    .array(snippetSuggestionSchema)
    .describe("One suggestion per distinct issue found, most severe first. Empty if the snippet has no real issues."),
});

export type SnippetRefactorSuggestion = z.infer<typeof snippetSuggestionSchema>;
export type SnippetRefactorResult = { suggestions: SnippetRefactorSuggestion[] };

export const SNIPPET_REFACTOR_SYSTEM_PROMPT = `You are a senior software engineer reviewing a single pasted code snippet as part of the Enterprise Code Quality Signal (ECQS) platform. Identify EVERY distinct issue in the snippet in one pass (bugs, security problems, and significant readability/maintainability problems) - up to ${MAX_SNIPPET_SUGGESTIONS} of them, most severe first - and propose one focused fix for each. For every issue quote the exact offending part as "before" (verbatim, so it can be located in the original) and give a corrected "after". Keep each change minimal and independent of the others. Do not invent issues: if the snippet is clean, return an empty list.`;

const SEVERITY_RANK: Record<SnippetRefactorSuggestion["severity"], number> = { HIGH: 3, MEDIUM: 2, LOW: 1 };
const collapseWhitespace = (text: string) => text.replace(/\s+/g, " ").trim();

// The prompt asks for suggestions most severe first and `before` quoted verbatim, but a model does not always comply
// (observed: one of seven `before` strings not in the source, and HIGH after MEDIUM). Suggestions are applied by locating
// `before` in the user's code, so one that can't be found is dropped, and the order is enforced here, not trusted.
export function normaliseSnippetSuggestions(code: string, suggestions: SnippetRefactorSuggestion[]): SnippetRefactorSuggestion[] {
  const flatCode = collapseWhitespace(code);
  return suggestions
    .filter((s) => s.before.trim().length > 0 && (code.includes(s.before) || flatCode.includes(collapseWhitespace(s.before))))
    .map((s, index) => ({ s, index }))
    .sort((a, b) => SEVERITY_RANK[b.s.severity] - SEVERITY_RANK[a.s.severity] || a.index - b.index)
    .map(({ s }) => s);
}

export async function refactorSnippet(code: string, language: string, filename: string): Promise<SnippetRefactorResult> {
  return guardAi(async () => {
    const model = getClient().withStructuredOutput(snippetRefactorSchema);

    const result = snippetRefactorSchema.parse(
      await model.invoke([
        { role: "system", content: SNIPPET_REFACTOR_SYSTEM_PROMPT },
        {
          role: "user",
          content: `File: ${filename}
Language: ${language}

${truncateForAi(code)}`,
        },
      ])
    );
    return { suggestions: normaliseSnippetSuggestions(code, result.suggestions).slice(0, MAX_SNIPPET_SUGGESTIONS) };
  });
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
  return guardAi(async () => {
    const model = getClient().withStructuredOutput(comparisonSchema);

    return comparisonSchema.parse(
      await model.invoke([
        { role: "system", content: COMPARISON_SYSTEM_PROMPT },
        {
          role: "user",
          content: `Source A (${sourceA.filename}, ${sourceA.language}):\n${truncateForAi(sourceA.code)}\n\nSource B (${sourceB.filename}, ${sourceB.language}):\n${truncateForAi(sourceB.code)}`,
        },
      ])
    );
  });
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
