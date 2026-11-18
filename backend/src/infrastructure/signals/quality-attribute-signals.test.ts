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
    expect(countAccessibilityViolations('<html><img src="a"><input type="text"><div onClick={go}>x</div></html>', "a.html")).toBe(4);
  });
  it("accepts labelled, alt-texted markup", () => {
    expect(countAccessibilityViolations('<html lang="en"><img src="a" alt="logo"><input id="n" type="text"><input type="hidden"><a href="/x">x</a></html>', "a.html")).toBe(0);
  });
  it("does not mistake comparisons or generics in ordinary code for markup", () => {
    expect(countAccessibilityViolations("for (int i = 0; i<a; i++) { if (a>1) {} }", "a.c")).toBeNull();
    expect(countAccessibilityViolations("type M<a, b> = Map<a, b>;", "a.ts")).toBeNull();
  });
  it("skips an element whose attributes are spread in, because the rule may be met there", () => {
    expect(countAccessibilityViolations("export const A = (p) => <img {...p} />;", "a.jsx")).toBe(0);
  });
  it("keeps an attribute after an arrow function inside the same tag", () => {
    expect(countAccessibilityViolations('<div onClick={() => go()} role="button">x</div>', "a.jsx")).toBe(0);
    expect(countAccessibilityViolations("<div onClick={() => go()}>x</div>", "a.jsx")).toBe(1);
  });
  it("counts an empty button without a label", () => {
    expect(countAccessibilityViolations("<button></button><button aria-label='x'></button>", "a.html")).toBe(1);
  });

  // A 200,000-character request used to be able to stall the API: these patterns were quadratic, one of them cubic.
  it.each([
    ["<img ", 39_000],
    ["<input ", 27_000],
    ["<a ", 65_000],
    ["<div onClick ", 15_000],
    ["<button ", 24_000],
    ["<html ", 33_000],
  ])("stays fast on %j repeated with no closing >", (unit, times) => {
    const t = Date.now();
    countAccessibilityViolations(unit.repeat(times), "a.jsx");
    expect(Date.now() - t).toBeLessThan(2000);
  });
});

describe("recoverability", () => {
  it("is null when no file does I/O", () => expect(recoverabilityCoverage([f("const a = 1;")])).toBeNull());
  it("is the share of I/O files with a retry, timeout or cleanup construct", () => {
    expect(recoverabilityCoverage([f("fetch(u)"), f("fetch(u, { signal: AbortSignal.timeout(5) })")])).toBe(50);
  });
  it("recognises calls that end in a bracket, such as open( and connect(", () => {
    expect(recoverabilityCoverage([f("with open('a.txt') as f:\n    print(f.read())\n", "a.py")])).toBe(100);
    expect(recoverabilityCoverage([f("sock.connect(addr)\n", "a.py")])).toBe(0);
  });
  it("does not give credit for a retry or timeout that is only mentioned in a comment", () => {
    expect(recoverabilityCoverage([f("// TODO add a timeout and retry\nasync function g() { return fetch('/x'); }\n")])).toBe(0);
  });
});

describe("adaptability", () => {
  it("counts lines that fix a host, an absolute path or a port, and skips comments", () => {
    const code = 'const u = "http://localhost:3000";\n// localhost in a comment\nconst p = "/home/me/data";\napp.listen(8080);\nconst ok = 1;\n';
    expect(countEnvironmentAssumptions([f(code)])).toBe(3);
  });
  it("is not fooled by a version number that contains 0.0.0.0", () => {
    expect(countEnvironmentAssumptions([f('const v = "10.0.0.0.1";\n')])).toBe(0);
  });
});

describe("installability", () => {
  it("is null when the input is not a manifest", () => expect(manifestPinnedPercent("x", null)).toBeNull());
  it("is the share of npm dependencies pinned to an exact version", () => {
    const pkg = JSON.stringify({ dependencies: { a: "1.0.0", b: "^2.0.0", c: "latest", d: "3.1.4" } });
    expect(manifestPinnedPercent(pkg, detectManifest(pkg, "package.json"))).toBe(50);
  });
  it("does not count ranges, urls, workspaces or hyphen ranges as pinned, but does count an exact alias or pre-release", () => {
    const pkg = JSON.stringify({ dependencies: { a: "npm:b@1.0.0", c: "1.2.3 - 2.0.0", d: "1 || 2", e: "1.2.3-beta.1", f: "github:x/y", g: ">=1 <2", h: "~1.2.3", i: "workspace:*" } });
    expect(manifestPinnedPercent(pkg, detectManifest(pkg, "package.json"))).toBe(25);
  });
  it("counts only == lines as pinned in requirements.txt", () => {
    const req = "flask==2.0.1\nrequests>=2\n";
    expect(manifestPinnedPercent(req, { ecosystem: "PyPI", entries: [{ name: "flask", version: "2.0.1" }] })).toBe(50);
  });
});

describe("sandbox probe marker", () => {
  const tag = "ECQS_PROBE_abc";
  it("reads memory, CPU and wall time and strips the marker, keeping the program's own output", () => {
    const r = extractProbe(`hello\n\n${tag} mem=52428800 cpu=123000 wall=456\n`, tag);
    expect(r.output).toBe("hello\n");
    expect(r.probe).toEqual({ peakMemoryMb: 50, cpuTimeMs: 123, wallTimeMs: 456 });
  });
  it("reports unreadable values as null and leaves output without a marker alone", () => {
    expect(extractProbe(`x\n${tag} mem= cpu= wall=\n`, tag).probe).toEqual({ peakMemoryMb: null, cpuTimeMs: null, wallTimeMs: null });
    expect(extractProbe("plain output", tag)).toEqual({ output: "plain output" });
  });
  it("ignores a marker with a different tag", () => {
    expect(extractProbe("\nECQS_PROBE_other mem=1 cpu=1 wall=1\n", tag).probe).toBeUndefined();
  });
  it("uses the last marker and strips every one, so a program that prints a forged line neither overrides nor leaks it", () => {
    const r = extractProbe(`\n${tag} mem=1 cpu=1 wall=1\n\n${tag} mem=2097152 cpu=2000 wall=9\n`, tag);
    expect(r.probe).toEqual({ peakMemoryMb: 2, cpuTimeMs: 2, wallTimeMs: 9 });
    expect(r.output).not.toContain(tag);
  });
});
