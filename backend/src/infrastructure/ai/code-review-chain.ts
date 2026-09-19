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

const SYSTEM_PROMPT = `You are a senior software engineer performing an automated code quality review \
as part of the Enterprise Code Quality Signal (ECQS) platform. You will be shown a bounded sample of \
files from a submitted repository (READMEs, package manifests, and source files, each truncated). \
Judge the code on readability, maintainability, structure, and any obvious correctness or safety concerns. \
Be specific and cite file names where relevant. If the sample is too sparse to judge confidently, say so \
in the summary and score conservatively.`;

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

export async function reviewCode(sourceSample: string, sourceUrl: string): Promise<CodeReview> {
  const model = getClient().withStructuredOutput(reviewSchema);

  return model.invoke([
    { role: "system", content: SYSTEM_PROMPT },
    {
      role: "user",
      content: `Repository: ${sourceUrl}\n\nSampled files:\n\n${sourceSample}`,
    },
  ]);
}
