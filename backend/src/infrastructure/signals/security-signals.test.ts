import { describe, expect, it } from "vitest";
import { detectSecrets } from "./security-signals";

describe("detectSecrets", () => {
  it("flags an AWS access key literal", () => {
    const content = 'const key = "AKIAABCDEFGHIJKLMNOP";';
    const findings = detectSecrets([{ path: "a.js", content }]);
    expect(findings.some((f) => f.kind === "AWS Access Key")).toBe(true);
  });

  it("flags a high-entropy string literal", () => {
    const content = 'const token = "Xk9#mQ7$pL2!vN8@rT4^wZ1&";';
    const findings = detectSecrets([{ path: "a.js", content }]);
    expect(findings.some((f) => f.kind === "High-Entropy String")).toBe(true);
  });

  it("flags a credential-named assignment", () => {
    const content = 'const password = "letmein12345";';
    const findings = detectSecrets([{ path: "a.js", content }]);
    expect(findings.some((f) => f.kind === "Generic API Key Assignment")).toBe(true);
  });

  it("does not flag an unrelated low-entropy string", () => {
    const content = 'const greeting = "hello world";';
    const findings = detectSecrets([{ path: "a.js", content }]);
    expect(findings).toHaveLength(0);
  });

  it("does not flag secret-shaped text that appears only in a comment", () => {
    const content = "// AKIAABCDEFGHIJKLMNOP looks like a key but isn't a string literal\nconst x = 1;";
    const findings = detectSecrets([{ path: "a.js", content }]);
    expect(findings).toHaveLength(0);
  });
});
