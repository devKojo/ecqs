import { describe, it, expect } from "vitest";
import { detectSecrets, maskSecretSnippet } from "./security-signals";

const GITHUB_TOKEN = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";

describe("secret masking", () => {
  it("never contains the secret value, only a hint and the length", () => {
    const masked = maskSecretSnippet(`"${GITHUB_TOKEN}"`);
    expect(masked).not.toContain(GITHUB_TOKEN);
    expect(masked).toContain("[redacted, 40 chars]");
    expect(masked.startsWith('"')).toBe(true);
  });

  it("gives no hint at all for a short value", () => {
    expect(maskSecretSnippet('"hunter2"')).toBe('"[redacted, 7 chars]"');
  });

  it("handles multi-line private keys and unquoted text", () => {
    const key = "`-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA7bq3\n-----END RSA PRIVATE KEY-----`";
    expect(maskSecretSnippet(key)).not.toContain("MIIEowIBAAKCAQEA7bq3");
    expect(maskSecretSnippet("bare-value-with-no-quotes-123")).not.toContain("with-no-quotes");
  });

  it("detectSecrets reports findings without leaking the literal", () => {
    const findings = detectSecrets([{ path: "a.js", content: `const gh = "${GITHUB_TOKEN}";\nconst password = "hunter2hunter2";\n` } as never]);
    expect(findings.length).toBeGreaterThanOrEqual(2);
    for (const f of findings) {
      expect(f.snippet).not.toContain(GITHUB_TOKEN);
      expect(f.snippet).not.toContain("hunter2hunter2");
    }
  });
});
