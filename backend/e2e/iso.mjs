// ISO/IEC 25010 assessments: the static quality-attribute signals, the sandbox probe, and the coverage view. ~1 min.
// Regression for the stall found in browser testing: the accessibility scan used patterns that were quadratic (one cubic) on
// input with many unclosed tags, so one 200,000-character request could block the API for minutes.
import { call, newUser, check, short, finish, requireBackend } from "./lib.mjs";
await requireBackend();
const tok = await newUser("iso");
const sa = (code, language, filename) => call("POST", "/workspace/static-analysis", { tok, body: { code, language, filename } });
const dyn = (code, language) => call("POST", "/workspace/dynamic-analysis", { tok, body: { code, language, filename: "x." + language } });
const sig = (r) => r.json?.signals ?? {};
const cov = (r) => r.json?.ecqs?.audit?.iso25010;
const names = (r) => cov(r).characteristics.flatMap((c) => c.subs).flatMap((s) => s.signals).map((s) => s.name);
const statusOf = (r, id) => cov(r).characteristics.find((c) => c.id === id)?.status;

// --- coverage view
let r = await sa("function a(x) { return x ? 1 : 2; }\nconsole.log(a(1));\n", "javascript", "a.js");
check("I01", "totals: 16 with a signal, 2 planned, 13 out of scope", JSON.stringify([cov(r).totals.implemented, cov(r).totals.planned, cov(r).totals.outOfScope]) === "[16,2,13]", short(cov(r).totals));
check("I02", "Repo-Analysis-only signals are not listed", !names(r).includes("testToCodeRatio") && !names(r).includes("aiQualityScore"));
check("I03", "Reliability and Maintainability read Assessed for clean JS", statusOf(r, "reliability") === "ASSESSED" && statusOf(r, "maintainability") === "ASSESSED", `${statusOf(r, "reliability")} ${statusOf(r, "maintainability")}`);
check("I04", "Usability is not applicable to non-markup input", statusOf(r, "usability") === "NOT_APPLICABLE_TO_INPUT" && sig(r).accessibilityViolationCount === null);
r = await sa("def f(x):\n    return x*2\n", "python", "a.py");
check("I05", "python: ESLint cannot be extracted, so Reliability stays Assessed in part", statusOf(r, "reliability") === "ASSESSED_PARTIALLY", statusOf(r, "reliability"));

// --- accessibility: real markup counted, lookalikes not
const acc = async (id, desc, code, lang, file, want) => { const x = await sa(code, lang, file); check(id, desc, sig(x).accessibilityViolationCount === want, `got ${sig(x).accessibilityViolationCount}, want ${want}`); };
await acc("I10", "JSX: img without alt + input without label = 2", 'export const A = () => <div><img src="a.png" /><input type="text" /></div>;\n', "jsx", "a.jsx", 2);
await acc("I11", "C comparison i<a; is not markup", "int main(){ int a=3; for(int i=0;i<a;i++){ if(a>1){} } return 0; }", "c", "a.c", null);
await acc("I12", "TS generics Map<a, b> are not markup", "type M<a, b> = Map<a, b>;\nexport const x: M<string, number> = new Map();\n", "typescript", "a.ts", null);
await acc("I13", "spread props are skipped", "export const A = (p) => <img {...p} />;\n", "jsx", "a.jsx", 0);
await acc("I14", "arrow in onClick does not hide role", '<div onClick={() => go()} role="button">x</div>', "jsx", "a.jsx", 0);
await acc("I15", "markup only in a comment or string is not counted", '// <img src="x">\nconst s = "<img src=1>";\n', "javascript", "a.js", null);

// --- recoverability / adaptability / installability
const one = async (id, desc, code, lang, file, key, want) => { const x = await sa(code, lang, file); check(id, desc, sig(x)[key] === want, `${key}=${sig(x)[key]}, want ${want}`); };
await one("I20", "fetch with no timeout or retry = 0%", "async function go() { return fetch('https://x.test/a'); }\n", "javascript", "io.js", "recoverabilityCoveragePercent", 0);
await one("I21", "fetch with AbortSignal.timeout and finally = 100%", "async function go() { try { return await fetch('https://x.test/a', { signal: AbortSignal.timeout(500) }); } finally { done(); } }\n", "javascript", "io.js", "recoverabilityCoveragePercent", 100);
await one("I22", "a timeout mentioned only in a comment earns nothing", "// TODO add a timeout and retry\nasync function g() { return fetch('/x'); }\n", "javascript", "io.js", "recoverabilityCoveragePercent", 0);
await one("I23", "python `with open(...)` is recognised as I/O with cleanup", "with open('a.txt') as f:\n    print(f.read())\n", "python", "a.py", "recoverabilityCoveragePercent", 100);
await one("I24", "no I/O means nothing to evaluate (null)", "const a = 1;\n", "javascript", "a.js", "recoverabilityCoveragePercent", null);
await one("I25", "localhost + absolute path + fixed port = 3", 'const u = "http://localhost:3000";\nconst p = "/home/me/data";\napp.listen(8080);\n', "javascript", "a.js", "hardcodedEnvironmentCount", 3);
await one("I26", "a 10.0.0.0.1 version string is not a host", 'const v = "10.0.0.0.1";\n', "javascript", "a.js", "hardcodedEnvironmentCount", 0);
await one("I27", "package.json: only exact versions count as pinned (2 of 8 = 25)", JSON.stringify({ dependencies: { a: "npm:b@1.0.0", c: "1.2.3 - 2.0.0", d: "1 || 2", e: "1.2.3-beta.1", f: "github:x/y", g: ">=1 <2", h: "~1.2.3", i: "workspace:*" } }), "json", "package.json", "installabilityPinnedPercent", 25);
await one("I28", "go.mod is exact (100)", "module x\n\ngo 1.21\n\nrequire (\n\tgithub.com/a/b v1.2.3\n)\n", "text", "go.mod", "installabilityPinnedPercent", 100);

// --- the stall: many unclosed tags at the size limit must not block the API
for (const [unit, times] of [["<img ", 39000], ["<input ", 27000], ["<div onClick ", 15000], ["<button ", 24000]]) {
  const t = Date.now();
  const x = await Promise.race([sa(unit.repeat(times), "jsx", "a.jsx"), new Promise((res) => setTimeout(() => res({ status: "TIMEOUT" }), 60000))]);
  const health = await call("POST", "/auth/login", { body: {}, timeout: 5000 });
  check(`I3${["<img ", "<input ", "<div onClick ", "<button "].indexOf(unit)}`, `${JSON.stringify(unit)} x${times} unclosed finishes and the API stays responsive`, x.status !== "TIMEOUT" && health.status === 400, `${x.status} ${Date.now() - t}ms`);
}

// --- sandbox probe
const d = async (id, desc, code, lang, test) => { const x = await dyn(code, lang); check(id, desc, test(x.json ?? {}), short({ exit: x.json?.exitCode, probe: x.json?.probe, out: (x.json?.output ?? "").slice(-40) })); };
await d("I40", "probe present with memory, CPU and wall time", "print('x')", "python", (j) => j.probe && j.probe.peakMemoryMb > 0 && j.probe.cpuTimeMs >= 0 && j.probe.wallTimeMs >= 0);
await d("I41", "wall time excludes container start-up (a trivial run is under 300 ms)", "print('x')", "python", (j) => j.probe?.wallTimeMs < 300);
await d("I42", "wall time follows the program (sleep 2s is 1.9-3.5 s)", "import time; time.sleep(2)", "python", (j) => j.probe?.wallTimeMs > 1900 && j.probe?.wallTimeMs < 3500);
await d("I43", "memory follows the program (a 100 MB allocation reads 100-200 MB)", "a = bytearray(100*1024*1024); print(len(a))", "python", (j) => j.probe?.peakMemoryMb > 100 && j.probe?.peakMemoryMb < 200);
await d("I44", "exit code and output are untouched by the probe", "import sys\nprint('o', end='')\nsys.exit(5)", "python", (j) => j.exitCode === 5 && j.output === "o");
await d("I45", "no probe line leaks into the output", "print('hello')", "python", (j) => j.output === "hello\n");
await d("I46", "a forged marker cannot override the real probe", "import os\nprint('\\n%s mem=1 cpu=1 wall=1' % os.environ.get('ECQS_PROBE_TAG'))", "python", (j) => j.probe?.peakMemoryMb > 1 && j.probe?.wallTimeMs !== 1);
await d("I47", "output beyond the capture limit still gets a probe", "print('y'*60000)", "python", (j) => !!j.probe && !/ECQS_PROBE/.test(j.output));
await d("I48", "a run that is killed reports no probe, not a wrong one", "import os,signal; os.kill(os.getppid(), 9)", "python", (j) => j.probe === undefined);
finish("iso");
