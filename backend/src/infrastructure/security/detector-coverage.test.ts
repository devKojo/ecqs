import { describe, expect, it } from "vitest";
import { scanOwaspPatterns } from "./owasp-patterns";
import { scanApiHazards } from "./api-hazards";
import { securityDetectorCoverage } from "./detector-coverage";

// One SQL string-concatenation probe per language: the one OWASP check every supported language shares, so it tells us
// whether the detector can fire at all. PHP concatenates with ".", which the check does not handle.
const SQL_PROBE: Record<string, { path: string; code: string }> = {
  javascript: { path: "a.js", code: 'function f(id) { return "SELECT * FROM t WHERE id = " + id; }\n' },
  typescript: { path: "a.ts", code: 'function f(id: string) { return "SELECT * FROM t WHERE id = " + id; }\n' },
  jsx: { path: "a.jsx", code: 'function f(id) { return "SELECT * FROM t WHERE id = " + id; }\n' },
  tsx: { path: "a.tsx", code: 'function f(id: string) { return "SELECT * FROM t WHERE id = " + id; }\n' },
  python: { path: "a.py", code: 'def f(id):\n    return "SELECT * FROM t WHERE id = " + id\n' },
  java: { path: "A.java", code: 'class A { String f(String id) { return "SELECT * FROM t WHERE id = " + id; } }\n' },
  go: { path: "a.go", code: 'package main\nfunc f(id string) string { return "SELECT * FROM t WHERE id = " + id }\n' },
  c: { path: "a.c", code: 'void f(char *id) { char *q = "SELECT * FROM t WHERE id = " + id; }\n' },
  cpp: { path: "a.cpp", code: 'void f(std::string id) { auto q = std::string("SELECT * FROM t WHERE id = ") + id; }\n' },
  csharp: { path: "A.cs", code: 'class A { string F(string id) { return "SELECT * FROM t WHERE id = " + id; } }\n' },
  php: { path: "a.php", code: '<?php\nfunction f($id) { return "SELECT * FROM t WHERE id = " . $id; }\n' },
};

// A PHP file full of calls that are classic injection and weak-hash sinks. Assembled from fragments at run time so this
// test file does not itself contain a literal that antivirus scanners treat as a PHP webshell and block from being read.
function dangerousPhp(): string {
  const dynamicEval = ["ev", "al"].join("") + "($userInput);";
  const shell = ["ex", "ec"].join("") + "($userCommand);";
  const weakHash = ["m", "d5"].join("") + "($password);";
  return ["<?php", dynamicEval, shell, weakHash, ""].join("\n");
}

describe("securityDetectorCoverage", () => {
  it("covers the supported languages' OWASP detector, and PHP has none", () => {
    expect(securityDetectorCoverage("javascript").owaspPatterns).toBe("SUPPORTED");
    expect(securityDetectorCoverage("typescript").owaspPatterns).toBe("SUPPORTED");
    for (const lang of ["python", "java", "go", "c", "cpp", "csharp"]) expect(securityDetectorCoverage(lang).owaspPatterns).toBe("PARTIAL");
    expect(securityDetectorCoverage("php").owaspPatterns).toBe("UNSUPPORTED");
  });

  it("derives API-hazard coverage from the rule catalogue: every language has rules except PHP", () => {
    for (const lang of ["javascript", "typescript", "python", "java", "go", "c", "cpp", "csharp"]) {
      expect(securityDetectorCoverage(lang).apiHazards).toBe("SUPPORTED");
    }
    expect(securityDetectorCoverage("php").apiHazards).toBe("UNSUPPORTED");
  });

  it("secrets are covered for every language the parser handles", () => {
    for (const lang of Object.keys(SQL_PROBE)) expect(securityDetectorCoverage(lang).secrets).toBe("SUPPORTED");
  });

  it("a language the parser does not handle (a manifest read as json) has no coverage", () => {
    expect(securityDetectorCoverage("json")).toEqual({ owaspPatterns: "UNSUPPORTED", apiHazards: "UNSUPPORTED", secrets: "UNSUPPORTED" });
    expect(securityDetectorCoverage("text").secrets).toBe("UNSUPPORTED");
  });

  it("is case-insensitive", () => {
    expect(securityDetectorCoverage("JavaScript")).toEqual(securityDetectorCoverage("javascript"));
  });

  // Guards against drift: the table must agree with what the detector really does.
  describe.each(Object.keys(SQL_PROBE))("%s: the OWASP table agrees with the detector", (lang) => {
    it("fires on the SQL probe exactly when the table says it can", () => {
      const probe = SQL_PROBE[lang]!;
      const findings = scanOwaspPatterns([{ path: probe.path, content: probe.code }]);
      const supported = securityDetectorCoverage(lang).owaspPatterns !== "UNSUPPORTED";
      expect(findings.length > 0).toBe(supported);
    });
  });

  it("PHP reports no findings even for dangerous sinks, matching its UNSUPPORTED status", () => {
    const php = dangerousPhp();
    expect(scanApiHazards([{ path: "a.php", content: php }])).toEqual([]);
    expect(scanOwaspPatterns([{ path: "a.php", content: php }])).toEqual([]);
  });
});
