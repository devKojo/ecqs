import { describe, expect, it } from "vitest";
import { countAccessibilityViolations, countEnvironmentAssumptions, manifestPinnedPercent, recoverabilityCoverage } from "./quality-attribute-signals";
import { detectManifest } from "@infra/security/osv-client";
import { extractProbe } from "@infra/sandbox/docker-sandbox";

const f = (content: string, path = "a.js") => ({ path, content });

describe("accessibility", () => {
  it("is null when the input has no markup", () => {
    expect(countAccessibilityViolations("const a = 1 < 2;")).toBeNull();
  });
  it("counts missing alt text, unlabelled controls, a missing page language and clickable divs", () => {
    expect(countAccessibilityViolations('<html><img src="a"><input type="text"><div onClick={go}>x</div></html>')).toBe(4);
  });
  it("accepts labelled, alt-texted markup", () => {
    expect(countAccessibilityViolations('<html lang="en"><img src="a" alt="logo"><input id="n" type="text"><input type="hidden"><a href="/x">x</a></html>')).toBe(0);
  });
});

describe("recoverability", () => {
  it("is null when no file does I/O", () => expect(recoverabilityCoverage([f("const a = 1;")])).toBeNull());
  it("is the share of I/O files with a retry, timeout or cleanup construct", () => {
    expect(recoverabilityCoverage([f("fetch(u)"), f("fetch(u, { signal: AbortSignal.timeout(5) })")])).toBe(50);
  });
});

describe("adaptability", () => {
  it("counts lines that fix a host, an absolute path or a port, and skips comments", () => {
    const code = 'const u = "http://localhost:3000";\n// localhost in a comment\nconst p = "/home/me/data";\napp.listen(8080);\nconst ok = 1;\n';
    expect(countEnvironmentAssumptions([f(code)])).toBe(3);
  });
});

describe("installability", () => {
  it("is null when the input is not a manifest", () => expect(manifestPinnedPercent("x", null)).toBeNull());
  it("is the share of npm dependencies pinned to an exact version", () => {
    const pkg = JSON.stringify({ dependencies: { a: "1.0.0", b: "^2.0.0", c: "latest", d: "3.1.4" } });
    expect(manifestPinnedPercent(pkg, detectManifest(pkg, "package.json"))).toBe(50);
  });
  it("counts only == lines as pinned in requirements.txt", () => {
    const req = "flask==2.0.1\nrequests>=2\n";
    expect(manifestPinnedPercent(req, { ecosystem: "PyPI", entries: [{ name: "flask", version: "2.0.1" }] })).toBe(50);
  });
});

describe("sandbox probe marker", () => {
  const tag = "ECQS_PROBE_abc";
  it("reads memory and CPU and strips the marker, keeping the program's own output", () => {
    const r = extractProbe(`hello\n\n${tag} mem=52428800 cpu=123000\n`, tag);
    expect(r.output).toBe("hello\n");
    expect(r.probe).toEqual({ peakMemoryMb: 50, cpuTimeMs: 123 });
  });
  it("reports unreadable values as null and leaves output without a marker alone", () => {
    expect(extractProbe(`x\n${tag} mem= cpu=\n`, tag).probe).toEqual({ peakMemoryMb: null, cpuTimeMs: null });
    expect(extractProbe("plain output", tag)).toEqual({ output: "plain output" });
  });
  it("ignores a marker with a different tag", () => {
    expect(extractProbe("\nECQS_PROBE_other mem=1 cpu=1\n", tag).probe).toBeUndefined();
  });
});
