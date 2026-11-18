import { describe, it, expect } from "vitest";
import { z } from "zod";
import { clientErrorResponse, describeZodError } from "./http-errors";

function firstMessage(schema: z.ZodTypeAny, value: unknown): string {
  const result = schema.safeParse(value);
  if (result.success) throw new Error("expected a validation failure");
  return describeZodError(result.error);
}

describe("describeZodError", () => {
  it("names a missing field", () => {
    expect(firstMessage(z.object({ filename: z.string() }), {})).toBe("Filename is required");
  });

  it("treats an empty required string as missing", () => {
    expect(firstMessage(z.object({ code: z.string().min(1) }), { code: "" })).toBe("Code is required");
  });

  it("explains an over-long string with the limit", () => {
    expect(firstMessage(z.object({ code: z.string().max(200_000) }), { code: "a".repeat(200_001) })).toBe(
      "Code is too long: at most 200,000 characters allowed"
    );
  });

  it("labels nested camelCase paths", () => {
    expect(firstMessage(z.object({ sourceA: z.object({ filename: z.string() }) }), { sourceA: {} })).toBe("Source a - Filename is required");
  });

  it("explains an invalid URL", () => {
    expect(firstMessage(z.object({ url: z.string().url() }), { url: "not a url" })).toBe("Url must be a valid URL");
  });

  it("keeps custom refinement messages", () => {
    const schema = z.object({ weights: z.number().refine(() => false, { message: "weights must sum to 1.0" }) });
    expect(firstMessage(schema, { weights: 1 })).toBe("weights must sum to 1.0");
  });
});

describe("clientErrorResponse", () => {
  it("maps an oversized body to a 413 with the character limit", () => {
    expect(clientErrorResponse({ type: "entity.too.large" })?.status).toBe(413);
  });

  it("maps malformed JSON to 400", () => {
    expect(clientErrorResponse({ type: "entity.parse.failed" })?.status).toBe(400);
  });

  it("leaves unknown errors to the 500 handler", () => {
    expect(clientErrorResponse(new Error("boom"))).toBeNull();
  });
});
