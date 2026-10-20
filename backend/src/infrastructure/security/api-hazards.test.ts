import { describe, it, expect } from "vitest";
import { API_HAZARD_RULES } from "./api-hazard-rules";
import { apiHazardPenalty, scanApiHazards, SEVERITY_PENALTY } from "./api-hazards";

function scan(code: string, path: string) {
  return scanApiHazards([{ path, content: code }]);
}

function ids(code: string, path: string): string[] {
  return scan(code, path).map((f) => f.ruleId);
}

interface Case {
  rule: string;
  path: string;
  /** Code that must trigger the rule. */
  positive: string;
  /** Similar-looking code that must NOT trigger it. */
  negative: string;
}

// One positive and one negative sample for every rule in the catalogue.
const CASES: Case[] = [
  // ---- JavaScript / TypeScript
  { rule: "js-new-buffer", path: "a.js", positive: "const b = new Buffer(10);", negative: "const b = Buffer.alloc(10);" },
  { rule: "js-crypto-createcipher", path: "a.js", positive: "const c = crypto.createCipher('aes192', pw);", negative: "const c = crypto.createCipheriv('aes-256-gcm', key, iv);" },
  { rule: "js-fs-exists", path: "a.js", positive: "fs.exists(p, cb);", negative: "fs.existsSync(p);\nfs.access(p, cb);" },
  { rule: "js-url-parse", path: "a.js", positive: "const u = url.parse(input);", negative: "const u = new URL(input);\nconst q = qs.parse(input);" },
  { rule: "js-util-legacy", path: "a.js", positive: "if (util.isArray(x)) {}", negative: "if (Array.isArray(x)) {}\nutil.isDeepStrictEqual(a, b);" },
  { rule: "js-document-write", path: "a.js", positive: "document.write('<b>' + name + '</b>');", negative: "el.textContent = name;" },
  { rule: "js-reject-unauthorized-false", path: "a.js", positive: "https.request({ host: h, rejectUnauthorized: false });", negative: "https.request({ host: h, rejectUnauthorized: true });" },
  { rule: "js-tls-reject-env", path: "a.js", positive: "process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';", negative: "process.env.NODE_TLS_REJECT_UNAUTHORIZED = '1';" },
  { rule: "js-function-constructor", path: "a.js", positive: "const f = new Function('a', 'return a');", negative: "const f = (a) => a;" },
  { rule: "js-implied-eval", path: "a.js", positive: "setTimeout('run()', 100);", negative: "setTimeout(() => run(), 100);" },
  { rule: "js-weak-hash", path: "a.ts", positive: "const h = crypto.createHash('md5').update(x);", negative: "const h = crypto.createHash('sha256').update(x);" },
  { rule: "js-math-random-secret", path: "a.js", positive: "const sessionToken = Math.random().toString(36);", negative: "const jitter = Math.random() * 100;" },
  { rule: "js-module-domain", path: "a.js", positive: "const d = require('domain');", negative: "const d = require('dns');" },

  // ---- Python
  { rule: "py-datetime-utcnow", path: "a.py", positive: "now = datetime.utcnow()", negative: "now = datetime.now(timezone.utc)" },
  { rule: "py-module-imp", path: "a.py", positive: "import imp\n", negative: "import importlib\n" },
  { rule: "py-module-distutils", path: "a.py", positive: "from distutils.core import setup\n", negative: "from setuptools import setup\n" },
  { rule: "py-module-asyncore", path: "a.py", positive: "import asyncore\n", negative: "import asyncio\n" },
  { rule: "py-ssl-wrap-socket", path: "a.py", positive: "s = ssl.wrap_socket(sock)", negative: "s = ctx.wrap_socket(sock, server_hostname=h)" },
  { rule: "py-pickle-load", path: "a.py", positive: "data = pickle.loads(blob)", negative: "data = json.loads(blob)" },
  { rule: "py-requests-verify-false", path: "a.py", positive: "r = requests.get(url, verify=False)", negative: "r = requests.get(url, verify=True)" },
  { rule: "py-tempfile-mktemp", path: "a.py", positive: "p = tempfile.mktemp()", negative: "fd, p = tempfile.mkstemp()" },
  { rule: "py-os-system", path: "a.py", positive: "os.system('ls ' + d)", negative: "cwd = os.getcwd()" },
  { rule: "py-eval-exec", path: "a.py", positive: "result = eval(user_input)", negative: "v = ast.literal_eval(text)\nx = eval('1 + 1')" },
  { rule: "py-hashlib-weak", path: "a.py", positive: "h = hashlib.md5(data)", negative: "h = hashlib.sha256(data)\ng = hashlib.md5(data, usedforsecurity=False)" },
  { rule: "py-random-secret", path: "a.py", positive: "api_token = random.choice(chars)", negative: "delay = random.random()\ntoken = secrets.token_hex(16)" },
  { rule: "py-unittest-aliases", path: "a.py", positive: "self.assertEquals(a, b)", negative: "self.assertEqual(a, b)" },

  // ---- Java
  { rule: "java-boxed-constructor", path: "A.java", positive: "class A { Integer f() { return new Integer(5); } }", negative: "class A { Integer f() { return Integer.valueOf(5); } }" },
  { rule: "java-finalize", path: "A.java", positive: "class A { protected void finalize() {} }", negative: "class A { void finalize(int x) {} void close() {} }" },
  { rule: "java-security-manager", path: "A.java", positive: "class A { void f() { SecurityManager sm = System.getSecurityManager(); } }", negative: "class A { void f() { Manager m = null; } }" },
  { rule: "java-weak-digest", path: "A.java", positive: 'class A { void f() throws Exception { MessageDigest.getInstance("MD5"); } }', negative: 'class A { void f() throws Exception { MessageDigest.getInstance("SHA-256"); } }' },
  { rule: "java-weak-cipher", path: "A.java", positive: 'class A { void f() throws Exception { Cipher.getInstance("DES/ECB/PKCS5Padding"); } }', negative: 'class A { void f() throws Exception { Cipher.getInstance("AES/GCM/NoPadding"); } }' },
  { rule: "java-thread-stop", path: "A.java", positive: "class A { void f(Thread workerThread) { workerThread.stop(); Thread.currentThread().suspend(); } }", negative: "class A { void f(Timer timer) { timer.stop(); } }" },
  { rule: "java-url-constructor", path: "A.java", positive: 'class A { void f() throws Exception { new URL("http://x"); } }', negative: 'class A { void f() throws Exception { URI.create("http://x"); } }' },
  { rule: "java-random-secret", path: "A.java", positive: "class A { void f() { int token = new Random().nextInt(); } }", negative: "class A { void f(SecureRandom sr) { int token = sr.nextInt(); int n = new Random().nextInt(); } }" },

  // ---- Go
  { rule: "go-ioutil", path: "a.go", positive: 'package main\nimport "io/ioutil"\n', negative: 'package main\nimport "io"\n' },
  { rule: "go-insecure-skip-verify", path: "a.go", positive: "package main\nfunc f() { c := &tls.Config{InsecureSkipVerify: true}; _ = c }", negative: "package main\nfunc f() { c := &tls.Config{InsecureSkipVerify: false}; _ = c }" },
  { rule: "go-math-rand-secret", path: "a.go", positive: 'package main\nimport "math/rand"\nfunc f() { token := rand.Int() }', negative: 'package main\nimport "crypto/rand"\nfunc f() { token := rand.Int() }' },
  { rule: "go-rand-seed", path: "a.go", positive: 'package main\nimport "math/rand"\nfunc f() { rand.Seed(1) }', negative: 'package main\nimport "math/rand"\nfunc f() { r := rand.New(rand.NewSource(1)); _ = r }' },
  { rule: "go-weak-hash-import", path: "a.go", positive: 'package main\nimport "crypto/md5"\n', negative: 'package main\nimport "crypto/sha256"\n' },
  { rule: "go-weak-cipher-import", path: "a.go", positive: 'package main\nimport "crypto/des"\n', negative: 'package main\nimport "crypto/aes"\n' },
  { rule: "go-unsafe-import", path: "a.go", positive: 'package main\nimport "unsafe"\n', negative: 'package main\nimport "unicode"\n' },
  { rule: "go-tls-old-version", path: "a.go", positive: "package main\nfunc f() { c := &tls.Config{MinVersion: tls.VersionTLS10}; _ = c }", negative: "package main\nfunc f() { c := &tls.Config{MinVersion: tls.VersionTLS13}; _ = c }" },

  // ---- C
  { rule: "c-gets", path: "a.c", positive: "void f(char *s) { gets(s); }", negative: "void f(char *s) { fgets(s, 10, stdin); }" },
  { rule: "c-strcpy", path: "a.c", positive: "void f(char *a, char *b) { strcpy(a, b); }", negative: "void f(char *a, char *b) { strlcpy(a, b, 8); }" },
  { rule: "c-strcat", path: "a.c", positive: "void f(char *a, char *b) { strcat(a, b); }", negative: "void f(char *a, char *b) { strncat(a, b, 4); }" },
  { rule: "c-sprintf", path: "a.c", positive: 'void f(char *a) { sprintf(a, "%d", 1); }', negative: 'void f(char *a) { snprintf(a, 8, "%d", 1); }' },
  { rule: "c-scanf-unbounded-string", path: "a.c", positive: 'void f(char *s) { scanf("%s", s); }', negative: 'void f(char *s) { scanf("%63s", s); }' },
  { rule: "c-tmpnam", path: "a.c", positive: "void f() { char *n = tmpnam(0); }", negative: 'void f() { char t[] = "/tmp/xXXXXXX"; int fd = mkstemp(t); }' },
  { rule: "c-system", path: "a.c", positive: "void f(char *cmd) { system(cmd); }", negative: 'void f() { system("clear"); }' },
  { rule: "c-rand-secret", path: "a.c", positive: "void f() { int session_id = rand(); }", negative: "void f() { int dice = rand(); }" },

  // ---- C++
  { rule: "cpp-auto-ptr", path: "a.cpp", positive: "#include <memory>\nvoid f() { std::auto_ptr<int> p; }", negative: "#include <memory>\nvoid f() { std::unique_ptr<int> p; }" },
  { rule: "cpp-random-shuffle", path: "a.cpp", positive: "void f(int *a, int *b) { std::random_shuffle(a, b); }", negative: "void f(int *a, int *b, std::mt19937 g) { std::shuffle(a, b, g); }" },

  // ---- C#
  { rule: "cs-binary-formatter", path: "A.cs", positive: "class A { void F() { var f = new BinaryFormatter(); } }", negative: "class A { void F() { var f = new XmlSerializer(typeof(int)); } }" },
  { rule: "cs-weak-hash", path: "A.cs", positive: "class A { void F() { var h = MD5.Create(); } }", negative: "class A { void F() { var h = SHA256.Create(); } }" },
  { rule: "cs-weak-cipher", path: "A.cs", positive: "class A { void F() { var c = new DESCryptoServiceProvider(); } }", negative: "class A { void F() { var c = Aes.Create(); } }" },
  { rule: "cs-thread-abort", path: "A.cs", positive: "class A { void F(Thread workerThread) { workerThread.Abort(); } }", negative: "class A { void F(Request req) { req.Abort(); } }" },
  { rule: "cs-cert-validation-disabled", path: "A.cs", positive: "class A { void F() { ServicePointManager.ServerCertificateValidationCallback = (s, c, ch, e) => true; } }", negative: "class A { void F() { ServicePointManager.ServerCertificateValidationCallback = (s, c, ch, e) => e == SslPolicyErrors.None; } }" },
  { rule: "cs-webclient", path: "A.cs", positive: "class A { void F() { var w = new WebClient(); } }", negative: "class A { void F() { var w = new HttpClient(); } }" },
  { rule: "cs-random-secret", path: "A.cs", positive: "class A { void F() { var token = new Random().Next(); } }", negative: "class A { void F() { var dice = new Random().Next(); } }" },
];

describe("api-hazard rule catalogue", () => {
  it("has a positive and a negative test case for every rule", () => {
    const tested = new Set(CASES.map((c) => c.rule));
    const missing = API_HAZARD_RULES.filter((r) => !tested.has(r.id)).map((r) => r.id);
    expect(missing).toEqual([]);
    const unknown = [...tested].filter((id) => !API_HAZARD_RULES.some((r) => r.id === id));
    expect(unknown).toEqual([]);
  });

  it("uses unique rule ids and complete metadata", () => {
    expect(new Set(API_HAZARD_RULES.map((r) => r.id)).size).toBe(API_HAZARD_RULES.length);
    for (const rule of API_HAZARD_RULES) {
      expect(rule.cweId, rule.id).toMatch(/^CWE-\d+$/);
      expect(rule.title.length, rule.id).toBeGreaterThan(3);
      expect(rule.message.length, rule.id).toBeGreaterThan(20);
      expect(rule.remediation.length, rule.id).toBeGreaterThan(10);
      expect(rule.languages.length, rule.id).toBeGreaterThan(0);
    }
  });

  it("has no OWASP-scanner duplicates", () => {
    // These patterns are already reported by owasp-patterns.ts and must not be double-counted.
    const forbidden = ["yaml", "subprocess", "runtime-exec", "innerhtml", "exec-command"];
    for (const rule of API_HAZARD_RULES) expect(forbidden.some((f) => rule.id.toLowerCase().includes(f)), rule.id).toBe(false);
  });
});

describe("scanApiHazards - every rule", () => {
  it.each(CASES)("$rule: flags the hazard", ({ rule, path, positive }) => {
    expect(ids(positive, path)).toContain(rule);
  });

  it.each(CASES)("$rule: ignores the safe look-alike", ({ rule, path, negative }) => {
    expect(ids(negative, path)).not.toContain(rule);
  });
});

describe("scanApiHazards - finding shape", () => {
  it("reports position, snippet and the rule's metadata", () => {
    const [finding] = scan("const a = 1;\nconst c = crypto.createCipher('aes192', pw);\n", "src/enc.js");
    expect(finding).toMatchObject({
      ruleId: "js-crypto-createcipher",
      category: "weak-crypto",
      severity: "high",
      cweId: "CWE-327",
      file: "src/enc.js",
      line: 2,
      deprecatedSince: "Node.js 10.0 (DEP0106)",
      removedIn: "Node.js 22.0",
      replacement: "crypto.createCipheriv()",
      confidence: "high",
    });
    expect(finding!.column).toBeGreaterThan(0);
    expect(finding!.snippet).toContain("createCipher");
    expect(finding!.snippet.length).toBeLessThanOrEqual(160);
  });

  it("omits optional metadata that a rule does not define", () => {
    const [finding] = scan("document.write(x);", "a.js");
    expect(finding).not.toHaveProperty("deprecatedSince");
    expect(finding).not.toHaveProperty("removedIn");
  });

  it("truncates a long snippet to 160 characters", () => {
    const [finding] = scan(`document.write("${"x".repeat(400)}" + y);`, "a.js");
    expect(finding!.snippet.length).toBeLessThanOrEqual(160);
  });

  it("reports the same rule once per line even when several matchers hit", () => {
    // `Buffer(10)` is both a call and (as `new Buffer(10)`) a construct; one finding per line either way.
    const found = scan("const a = new Buffer(10), b = Buffer(20);\nconst c = new Buffer(30);", "a.js").filter((f) => f.ruleId === "js-new-buffer");
    expect(found.map((f) => f.line)).toEqual([1, 2]);
  });

  it("reports the same rule on different lines separately and sorts by line", () => {
    const found = scan("url.parse(a);\nfoo();\nurl.parse(b);\ndocument.write(c);", "a.js");
    expect(found.map((f) => `${f.ruleId}@${f.line}`)).toEqual(["js-url-parse@1", "js-url-parse@3", "js-document-write@4"]);
  });
});

describe("scanApiHazards - scoping", () => {
  it("applies JS rules to every JS-family extension", () => {
    for (const path of ["a.js", "a.jsx", "a.ts", "a.tsx"]) expect(ids("fs.exists(p, cb);", path), path).toContain("js-fs-exists");
  });

  it("does not apply a language's rules to another language", () => {
    // `gets(s)` is a C hazard; in a JS file it is just a function call.
    expect(ids("gets(s);", "a.js")).not.toContain("c-gets");
    expect(ids("datetime.utcnow()", "a.js")).not.toContain("py-datetime-utcnow");
    expect(ids("void f(char *s) { gets(s); }", "a.cpp")).toContain("c-gets");
  });

  it("scans several files of different languages in one call", () => {
    const findings = scanApiHazards([
      { path: "a.py", content: "import imp\n" },
      { path: "b.java", content: "class B { void f() { new Integer(1); } }" },
      { path: "c.txt", content: "gets(s);" },
    ]);
    expect(findings.map((f) => `${f.file}:${f.ruleId}`)).toEqual(["a.py:py-module-imp", "b.java:java-boxed-constructor"]);
  });

  it("requires a secret-looking name for weak-random rules", () => {
    expect(ids("const apiKey = Math.random();", "a.js")).toContain("js-math-random-secret");
    expect(ids("const password = [Math.random()];", "a.js")).toContain("js-math-random-secret");
    expect(ids("function makeToken() { return Math.random(); }", "a.js")).toContain("js-math-random-secret");
    expect(ids("const monkey = Math.random();\nconst keyboard = Math.random();", "a.js")).not.toContain("js-math-random-secret");
    expect(ids("function makeColour() { return Math.random(); }", "a.js")).not.toContain("js-math-random-secret");
  });

  it("flags Python keyword arguments only inside a matching HTTP call", () => {
    expect(ids("requests.post(u, data=d, verify=False)", "a.py")).toContain("py-requests-verify-false");
    expect(ids("check(verify=False)", "a.py")).not.toContain("py-requests-verify-false");
  });

  it("treats `require('x')` like an import for JS import rules", () => {
    expect(ids("const d = require('domain');", "a.js")).toContain("js-module-domain");
    expect(ids("import d from 'domain';", "a.ts")).toContain("js-module-domain");
  });

  it("does not flag text inside comments or strings", () => {
    expect(ids("// new Buffer(10)\nconst s = 'fs.exists(p)';", "a.js")).toEqual([]);
  });

  it("returns nothing for an unparseable or unsupported file", () => {
    expect(scan("", "a.js")).toEqual([]);
    expect(scan("gets(x);", "notes.md")).toEqual([]);
  });
});

describe("apiHazardPenalty", () => {
  it("sums the severity weights", () => {
    expect(apiHazardPenalty([])).toBe(0);
    expect(apiHazardPenalty([{ severity: "critical" }, { severity: "high" }, { severity: "medium" }, { severity: "low" }])).toBe(
      SEVERITY_PENALTY.critical + SEVERITY_PENALTY.high + SEVERITY_PENALTY.medium + SEVERITY_PENALTY.low
    );
    expect(SEVERITY_PENALTY).toEqual({ critical: 25, high: 15, medium: 8, low: 3 });
  });

  it("is capped at 100", () => {
    expect(apiHazardPenalty(Array.from({ length: 20 }, () => ({ severity: "critical" as const })))).toBe(100);
  });
});
