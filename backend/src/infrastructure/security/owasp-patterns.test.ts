import { describe, expect, it } from "vitest";
import { scanOwaspPatterns } from "./owasp-patterns";

describe("scanOwaspPatterns", () => {
  it("flags SQL built via template interpolation", () => {
    const content = "db.query(`SELECT * FROM users WHERE id = ${id}`);";
    const findings = scanOwaspPatterns([{ path: "a.js", content }]);
    expect(findings.some((f) => f.cweId === "CWE-89")).toBe(true);
  });

  it("flags SQL built via string concatenation with no query() call in view", () => {
    const content = `
      const username = req.body.username;
      const password = req.body.password;

      const sql =
        "SELECT * FROM users WHERE username = '" +
        username +
        "' AND password = '" +
        password +
        "'";
    `;
    const findings = scanOwaspPatterns([{ path: "a.js", content }]);
    expect(findings.some((f) => f.cweId === "CWE-89")).toBe(true);
  });

  it("does not flag a pure string literal with no concatenated identifier", () => {
    const content = 'const sql = "SELECT * FROM users";';
    const findings = scanOwaspPatterns([{ path: "a.js", content }]);
    expect(findings.some((f) => f.cweId === "CWE-89")).toBe(false);
  });

  it("does not flag a parameterised SQL query", () => {
    const content = 'db.query("SELECT * FROM users WHERE id = ?", [id]);';
    const findings = scanOwaspPatterns([{ path: "a.js", content }]);
    expect(findings.some((f) => f.cweId === "CWE-89")).toBe(false);
  });

  it("flags innerHTML assignment", () => {
    const content = "el.innerHTML = userInput;";
    const findings = scanOwaspPatterns([{ path: "a.js", content }]);
    expect(findings.some((f) => f.cweId === "CWE-79")).toBe(true);
  });

  it("flags fs.readFile with a request-derived path", () => {
    const content = "fs.readFile(req.query.path, cb);";
    const findings = scanOwaspPatterns([{ path: "a.js", content }]);
    expect(findings.some((f) => f.cweId === "CWE-22")).toBe(true);
  });

  it("flags a hardcoded credential comparison", () => {
    const content = 'if (password === "hunter2") { ok(); }';
    const findings = scanOwaspPatterns([{ path: "a.js", content }]);
    expect(findings.some((f) => f.cweId === "CWE-798")).toBe(true);
  });

  it("flags Python subprocess with shell=True", () => {
    const content = "subprocess.call(cmd, shell=True)";
    const findings = scanOwaspPatterns([{ path: "a.py", content }]);
    expect(findings.some((f) => f.cweId === "CWE-78")).toBe(true);
  });

  it("flags Go exec.Command", () => {
    const content = 'package main\nfunc f() {\n  exec.Command("sh", "-c", userInput)\n}';
    const findings = scanOwaspPatterns([{ path: "a.go", content }]);
    expect(findings.some((f) => f.cweId === "CWE-78")).toBe(true);
  });
});
