import type { ZodError, ZodIssue } from "zod";

// "sourceA" -> "Source A", "weightProfileId" -> "Weight profile id"
function humanize(segment: string | number): string {
  const spaced = String(segment)
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/([a-z])([A-Z0-9])/g, "$1 $2")
    .toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function fieldLabel(issue: ZodIssue): string {
  const named = issue.path.filter((p): p is string => typeof p === "string");
  return named.length ? named.map(humanize).join(" - ") : "Request";
}

function describeIssue(issue: ZodIssue): string {
  const label = fieldLabel(issue);
  switch (issue.code) {
    case "invalid_type":
      return issue.received === "undefined" ? `${label} is required` : `${label} has the wrong type (expected ${issue.expected})`;
    case "too_small":
      if (issue.type === "string" && Number(issue.minimum) <= 1) return `${label} is required`;
      return issue.type === "string" ? `${label} must be at least ${issue.minimum} characters` : issue.message;
    case "too_big":
      return issue.type === "string" ? `${label} is too long: at most ${Number(issue.maximum).toLocaleString("en-US")} characters allowed` : issue.message;
    case "invalid_string":
      if (issue.validation === "url") return `${label} must be a valid URL`;
      if (issue.validation === "email") return "Enter a valid email address";
      if (issue.validation === "uuid") return `${label} is not a valid id`;
      return issue.message;
    default:
      // Custom schema messages are already written as sentences.
      return issue.message;
  }
}

// One readable sentence for the first problem found; the structured detail stays in `details`.
export function describeZodError(err: ZodError): string {
  const first = err.issues[0];
  return first ? describeIssue(first) : "The request was not valid";
}

interface HttpLikeError {
  status?: number;
  statusCode?: number;
  type?: string;
}

// Errors thrown by Express' own middleware (body-parser) that are the client's fault, not ours.
export function clientErrorResponse(err: unknown): { status: number; error: string } | null {
  const e = err as HttpLikeError | null;
  if (e?.type === "entity.too.large") {
    return { status: 413, error: "That request is too large (the limit is 1 MB). Source code is limited to 200,000 characters per source." };
  }
  if (e?.type === "entity.parse.failed") {
    return { status: 400, error: "The request body isn't valid JSON." };
  }
  if (e?.type === "encoding.unsupported" || e?.type === "charset.unsupported") {
    return { status: 415, error: "Unsupported content encoding." };
  }
  return null;
}
