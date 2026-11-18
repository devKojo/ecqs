import { describe, it, expect } from "vitest";
import { CODE_CHUNK_CHARS, snippetScript, splitCodeForEnv } from "./docker-sandbox";

describe("snippet code transport", () => {
  it("keeps every environment variable under the 128 KB Linux limit, even for a 200,000-char source", () => {
    const env = splitCodeForEnv("x".repeat(200_000));
    expect(Object.keys(env).length).toBeGreaterThan(1);
    for (const value of Object.values(env)) expect(value.length).toBeLessThanOrEqual(CODE_CHUNK_CHARS);
  });

  it("round-trips: the chunks re-joined in order decode to the original, including multi-byte text", () => {
    const code = "const s = '世界😀';\n".repeat(20_000);
    const env = splitCodeForEnv(code);
    const joined = Object.keys(env).map((_, i) => env[`CODE_B64_${i}`]).join("");
    expect(Buffer.from(joined, "base64").toString("utf8")).toBe(code);
  });

  it("produces one chunk for a tiny source and the script references each chunk in order", () => {
    const env = splitCodeForEnv("a");
    expect(Object.keys(env)).toEqual(["CODE_B64_0"]);
    const script = snippetScript(["CODE_B64_0", "CODE_B64_1", "CODE_B64_2"]);
    expect(script).toContain(`"$CODE_B64_0" "$CODE_B64_1" "$CODE_B64_2"`);
    expect(script).toContain("base64 -d");
  });
});
