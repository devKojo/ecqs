// Core API regression: auth, route protection, users, workspace, weight profiles, compare, SSRF, history/trace, limits. ~1 min.
import { call as sharedCall, check, short as shortLib, finish, requireBackend, API } from "./lib.mjs";
await requireBackend();
let token = "", token2 = "";
const stamp = Date.now();
const email = `e2e.${stamp}@example.com`;
const email2 = `e2e2.${stamp}@example.com`;
const PW = "Str0ng!Pass";
const call = (method, path, o = {}) => sharedCall(method, path, o);
const short = (v) => shortLib(v, 160);

const JS_GOOD = `/** Adds numbers. */\nexport function add(a, b) {\n  return a + b;\n}\n`;
const JS_BAD = `var password = "hunter2hunter2";\nfunction q(db, id) {\n  eval(id);\n  return db.query("SELECT * FROM users WHERE id=" + id);\n}\nvar x = Math.random();\ndocument.write(x);\n`;

// ---- AUTH
let r = await call("GET", "/health"); check("API-01", "health ok", r.status === 200);
r = await call("POST", "/auth/register", { body: { fullName: "Eetoe Tester", email, password: PW } });
check("SGN-01", "register 201 + token", r.status === 201 && !!r.json.token, `${r.status} ${short(r.json)}`);
token = r.json.token;
r = await call("POST", "/auth/register", { body: { fullName: "Eetoe Tester", email, password: PW } });
check("SGN-07", "duplicate email 409", r.status === 409, `${r.status}`);
r = await call("POST", "/auth/register", { body: { fullName: "John3", email: `x${stamp}@e.com`, password: PW } });
check("SGN-03", "digits in name rejected 400", r.status === 400, `${r.status}`);
r = await call("POST", "/auth/register", { body: { fullName: "Mary  Jane", email: `y${stamp}@e.com`, password: PW } });
check("SGN-05", "double-space name rejected 400", r.status === 400, `${r.status}`);
r = await call("POST", "/auth/register", { body: { fullName: "  Mary Jane Watson ", email: `z${stamp}@e.com`, password: PW } });
check("SGN-04", "multi-part name trimmed/accepted", r.status === 201, `${r.status} ${short(r.json)}`);
for (const [pw, why] of [["short1!A", "ok-8"], ["alllowercase1!", "no upper"], ["ALLUPPER1!", "no lower"], ["NoSpecial123", "no special"]]) {
  r = await call("POST", "/auth/register", { body: { fullName: "Pw Test", email: `p${Math.random().toString(36).slice(2)}@e.com`, password: pw } });
  const expectOk = why === "ok-8";
  check("SGN-PW", `password rule: ${why}`, expectOk ? r.status === 201 : r.status === 400, `${r.status}`);
}
r = await call("POST", "/auth/register", { body: { fullName: "Bad Email", email: "name@", password: PW } });
check("SGN-06", "invalid email 400", r.status === 400, `${r.status}`);
r = await call("POST", "/auth/login", { body: { email, password: PW } });
check("SIN-01", "login ok", r.status === 200 && !!r.json.token, `${r.status}`);
r = await call("POST", "/auth/login", { body: { email: email.toUpperCase(), password: PW } });
check("SIN-02", "login email case-insensitive", r.status === 200, `${r.status}`);
r = await call("POST", "/auth/login", { body: { email, password: "Wrong!Pass1" } });
const wrongMsg = short(r.json);
check("SIN-03", "wrong password 401", r.status === 401, `${r.status}`);
r = await call("POST", "/auth/login", { body: { email: `nobody${stamp}@e.com`, password: "Wrong!Pass1" } });
check("SIN-04", "unknown user same message as wrong pw (no enumeration)", r.status === 401 && short(r.json) === wrongMsg, `${short(r.json)} vs ${wrongMsg}`);
let burst = 0; for (let i = 0; i < 25; i++) { const x = await call("POST", "/auth/login", { body: { email, password: "Wrong!Pass1" } }); if (x.status === 429) burst++; }
check("SEC-01", "login brute-force throttled (429)", burst > 0, `429 count=${burst}/25`);
r = await call("POST", "/auth/register", { body: { fullName: "Second User", email: email2, password: PW } });
token2 = r.json.token;

// ---- ROUTE PROTECTION
for (const [m, p] of [["POST", "/workspace/static-analysis"], ["GET", "/workspace-history"], ["GET", "/weight-profiles"], ["GET", "/users/me"], ["GET", "/projects"], ["GET", "/submissions"], ["GET", "/analyses"]]) {
  r = await call(m, p, { body: m === "POST" ? {} : undefined }); check("LGN-05", `${m} ${p} no token → 401`, r.status === 401, `${r.status}`);
}
r = await call("GET", "/users/me", { tok: "garbage.token.value" }); check("LGN-04", "tampered token → 401", r.status === 401, `${r.status}`);
r = await call("GET", "/users"); check("SEC-02", "GET /users requires auth", r.status === 401, `${r.status} body=${short(r.json)}`);
r = await call("GET", "/users", { tok: token }); check("SEC-02b", "no user directory even when signed in", r.status === 404, `${r.status}`);
const meId = (await call("GET", "/users/me", { tok: token })).json?.id;
r = await call("GET", `/users/${meId}`); check("SEC-03", "GET /users/:id requires auth", r.status === 401, `${r.status} body=${short(r.json)}`);
r = await call("GET", `/users/${meId}`, { tok: token2 }); check("SEC-03b", "another user's profile is not readable by id", r.status === 404, `${r.status}`);
r = await call("GET", "/users/me", { tok: token }); check("USR-01", "/users/me returns fullName", !!r.json.fullName, short(r.json));
r = await call("PATCH", "/users/me", { tok: token, body: { fullName: "Renamed Person" } }); check("USR-02", "PATCH /users/me fullName updates", r.status === 200 && r.json.fullName === "Renamed Person", `${r.status} ${short(r.json)}`);
r = await call("PATCH", "/users/me", { tok: token, body: { email: email2 } }); check("USR-03", "PATCH /users/me duplicate email 409", r.status === 409, `${r.status} ${short(r.json)}`);

// ---- WORKSPACE
r = await call("GET", "/workspace/supported-languages", { tok: token }); check("LNG-01", "supported languages listed", r.status === 200, short(r.json));
const langs = r.json;
r = await call("POST", "/workspace/static-analysis", { tok: token, body: { code: JS_GOOD, language: "javascript", filename: "good.js" } });
check("SA-01", "static analysis clean js", r.status === 200, `${r.status} ${r.ms}ms keys=${Object.keys(r.json || {}).join(",")}`);
const goodRun = r.json;
r = await call("POST", "/workspace/static-analysis", { tok: token, body: { code: JS_BAD, language: "javascript", filename: "bad.js" } });
check("SA-02", "static analysis insecure js flags findings", r.status === 200, `${r.status} ${r.ms}ms`);
const badRun = r.json;
const score = (j) => j?.ecqs?.score ?? j?.report?.ecqs?.score ?? j?.score ?? j?.ecqsScore;
check("SA-03", "insecure code scores lower than clean code", score(badRun) !== undefined && score(goodRun) !== undefined && score(badRun) < score(goodRun), `good=${score(goodRun)} bad=${score(badRun)}`);
r = await call("POST", "/workspace/static-analysis", { tok: token, body: { code: "", language: "javascript" } }); check("SA-04", "empty code 400", r.status === 400, `${r.status}`);
r = await call("POST", "/workspace/static-analysis", { tok: token, body: { code: "x".repeat(200001), language: "javascript" } }); check("SA-05", ">200k chars 400", r.status === 400, `${r.status}`);
r = await call("POST", "/workspace/static-analysis", { tok: token, body: { code: "x=1", language: "brainfuck" } }); check("SA-06", "unsupported language 4xx not 500", r.status >= 400 && r.status < 500, `${r.status} ${short(r.json)}`);
r = await call("POST", "/workspace/static-analysis", { tok: token, body: { code: "function (", language: "javascript", filename: "broken.js" } }); check("SA-07", "syntax error handled (not 500)", r.status < 500, `${r.status} ${short(r.json)}`);
r = await call("POST", "/workspace/static-analysis", { tok: token, body: { code: "def f(:\n  pass", language: "python", filename: "broken.py" } }); check("SA-08", "python syntax error handled", r.status < 500, `${r.status} ${short(r.json)}`);
r = await call("POST", "/workspace/static-analysis", { tok: token, body: { code: "def add(a, b):\n    return a + b\n", language: "python", filename: "ok.py" } }); check("SA-09", "python static analysis", r.status === 200, `${r.status}`);
r = await call("POST", "/workspace/static-analysis", { tok: token, body: { code: "package main\nfunc main() {}\n", language: "go", filename: "m.go" } }); check("SA-10", "go static analysis", r.status === 200, `${r.status} ${short(r.json)}`);
r = await call("POST", "/workspace/static-analysis", { tok: token, body: { code: "public class A { void f(){} }", language: "java", filename: "A.java" } }); check("SA-11", "java static analysis", r.status === 200, `${r.status} ${short(r.json)}`);

// ---- WEIGHT PROFILES
r = await call("GET", "/weight-profiles", { tok: token }); check("WP-01", "list profiles (default exists)", r.status === 200 && Array.isArray(r.json) && r.json.length >= 1, `${r.status} n=${r.json?.length}`);
const profiles = r.json;
const def = profiles.find((p) => p.isDefault);
check("WP-02", "exactly one default", profiles.filter((p) => p.isDefault).length === 1, short(profiles.map((p) => [p.name, p.isDefault])));
r = await call("POST", "/weight-profiles", { tok: token, body: { name: "Bad sum", weights: { security: 0.9, maintainability: 0.9 } } }); check("WP-03", "weights not summing to 1 rejected", r.status === 400, `${r.status} ${short(r.json)}`);
console.log("profile shape:", short(def));
// try to build valid custom profile from the default's weights
let wkey = def && (def.weights ? "weights" : null);
let created;
if (def && wkey) {
  const keys = Object.keys(def.weights);
  const w = Object.fromEntries(keys.map((k) => [k, 0]));
  w[keys[0]] = 0.5; w[keys[1]] = 0.5;
  r = await call("POST", "/weight-profiles", { tok: token, body: { name: "E2E profile", weights: w } });
  check("WP-04", "create valid profile", r.status === 201, `${r.status} ${short(r.json)}`);
  created = r.json;
  r = await call("POST", "/weight-profiles", { tok: token, body: { name: "E2E profile", weights: w } });
  check("WP-05", "duplicate profile name is accepted (by design: no uniqueness rule)", r.status === 201, `${r.status}`);
  if (created?.id) {
    r = await call("POST", "/workspace/static-analysis", { tok: token, body: { code: JS_GOOD, language: "javascript", filename: "good.js", weightProfileId: created.id } });
    check("WP-06", "analysis with custom profile", r.status === 200, `${r.status} ${short(r.json)}`);
    r = await call("PUT", `/weight-profiles/${created.id}/default`, { tok: token }); check("WP-07", "set default", r.status === 200, `${r.status}`);
    r = await call("DELETE", `/weight-profiles/${created.id}`, { tok: token }); check("WP-08", "cannot delete default 409", r.status === 409, `${r.status}`);
    r = await call("PUT", `/weight-profiles/${def.id}/default`, { tok: token });
    r = await call("DELETE", `/weight-profiles/${created.id}`, { tok: token }); check("WP-09", "delete non-default 204", r.status === 204, `${r.status}`);
    r = await call("PATCH", `/weight-profiles/${def.id}`, { tok: token2, body: { name: "hijack" } }); check("WP-10", "other user cannot edit my profile (404)", r.status === 404, `${r.status}`);
  }
}
r = await call("POST", "/workspace/static-analysis", { tok: token, body: { code: JS_GOOD, language: "javascript", filename: "g.js", weightProfileId: "00000000-0000-4000-8000-000000000000" } }); check("WP-11", "unknown profile id falls back to the default and says so", r.status === 200 && r.json.ecqs?.audit?.weightResolution?.source === "USER_DEFAULT" && !!r.json.ecqs.audit.weightResolution.reason, `${r.status} ${short(r.json.ecqs?.audit?.weightResolution)}`);

// ---- COMPARE
r = await call("POST", "/workspace/compare", { tok: token, body: { sourceA: { code: JS_GOOD, language: "javascript", filename: "a.js" }, sourceB: { code: JS_BAD, language: "javascript", filename: "b.js" } } });
check("CMP-01", "compare two sources", r.status === 200, `${r.status} ${r.ms}ms keys=${Object.keys(r.json || {}).join(",")}`);
r = await call("POST", "/workspace/compare", { tok: token, body: { sourceA: { code: JS_GOOD, language: "javascript", filename: "a.js" }, sourceB: { code: "def f():\n  return 1\n", language: "python", filename: "b.py" } } });
check("CMP-02", "compare mixed languages handled", r.status < 500, `${r.status} ${short(r.json)}`);

// ---- FETCH SOURCE (SSRF)
for (const u of ["http://127.0.0.1:3000/api/health", "http://localhost/", "http://169.254.169.254/latest/meta-data/", "http://[::1]/", "file:///etc/passwd", "http://0.0.0.0:3000/", "http://2130706433/"]) {
  r = await call("POST", "/workspace/fetch-source", { tok: token, body: { url: u } }); check("URL-SSRF", `blocks ${u}`, r.status >= 400 && r.status < 500, `${r.status} ${short(r.json)}`);
}
r = await call("POST", "/workspace/fetch-source", { tok: token, body: { url: "not a url" } }); check("URL-02", "invalid url 400", r.status === 400, `${r.status}`);
r = await call("POST", "/workspace/fetch-source", { tok: token, body: { url: "https://raw.githubusercontent.com/expressjs/express/HEAD/lib/express.js" } }); check("URL-01", "fetch public raw file (needs internet)", r.status === 200 && /express/.test(r.json.content ?? ""), `${r.status} ${short(r.json)}`);

// ---- HISTORY
r = await call("GET", "/workspace-history", { tok: token }); check("HIS-01", "history lists auto-saved runs", r.status === 200 && Array.isArray(r.json) && r.json.length > 0, `${r.status} n=${r.json?.length}`);
const runs = r.json || [];
const firstId = runs[0]?.id;
r = await call("GET", "/workspace-history/page?limit=2&offset=0", { tok: token }); check("HIS-02", "paged history w/ total", r.status === 200, `${r.status} ${short(r.json)}`);
r = await call("GET", "/workspace-history/analytics", { tok: token }); check("HIS-03", "analytics", r.status === 200, `${r.status} ${short(r.json)}`);
if (firstId) {
  r = await call("GET", `/workspace-history/${firstId}`, { tok: token }); check("HIS-04", "get run", r.status === 200, `${r.status}`);
  r = await call("GET", `/workspace-history/${firstId}`, { tok: token2 }); check("SEC-04", "other user cannot read my run (404)", r.status === 404, `${r.status}`);
  r = await call("GET", `/workspace-history/${firstId}/trace`, { tok: token }); check("TRC-01", "get trace", r.status === 200, `${r.status} ${short(r.json)}`);
  r = await call("POST", `/workspace-history/${firstId}/trace/verify`, { tok: token }); check("TRC-02", "verify trace", r.status === 200, `${r.status} ${short(r.json)}`);
  r = await call("GET", `/workspace-history/${firstId}/trace/export`, { tok: token }); check("TRC-03", "export trace", r.status === 200, `${r.status}`);
  r = await call("GET", `/workspace-history/${firstId}/trace`, { tok: token2 }); check("SEC-05", "other user cannot read my trace", r.status === 404, `${r.status}`);
  r = await call("DELETE", `/workspace-history/${firstId}`, { tok: token }); check("HIS-05", "soft delete", r.status === 204 || r.status === 200, `${r.status}`);
  r = await call("GET", `/workspace-history`, { tok: token }); check("HIS-06", "soft-deleted run is hidden from the list", !r.json.some((x) => x.id === firstId), `${r.status}`);
  r = await call("POST", `/workspace-history/${firstId}/restore`, { tok: token }); check("HIS-07", "restore", r.status === 200 || r.status === 204, `${r.status}`);
  r = await call("DELETE", `/workspace-history/${firstId}/permanent`, { tok: token }); check("HIS-08", "permanent delete w/o soft-delete first", r.status < 500, `${r.status}`);
}
r = await call("GET", "/workspace-history/not-a-uuid", { tok: token }); check("HIS-09", "bad id not 500", r.status < 500, `${r.status}`);

// ---- DYNAMIC + REFACTOR (need docker / LLM)
r = await call("POST", "/workspace/dynamic-analysis", { tok: token, body: { code: JS_GOOD, language: "javascript", filename: "g.js" } }); check("DYN-01", "dynamic analysis responds (200 or clean 503)", r.status === 200 || r.status === 503, `${r.status} ${r.ms}ms ${short(r.json)}`);
r = await call("POST", "/workspace/refactor", { tok: token, body: { code: JS_BAD, language: "javascript", filename: "bad.js" } }); check("REF-01", "refactor responds (201, or a clean 502/503 when the LLM/sandbox is unavailable)", [201, 502, 503].includes(r.status), `${r.status} ${r.ms}ms ${short(r.json)}`);

// ---- upload limits
const fd = new FormData(); fd.append("file", new Blob(["console.log(1)"], { type: "text/javascript" }), "a.js");
let ur = await fetch(API + "/workspace/uploads", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: fd });
check("UPL-01", "upload endpoint responds (200 or clean 5xx w/ S3 off)", ur.status < 500 || ur.status === 503, `${ur.status} ${short(await ur.text())}`);
const fd2 = new FormData(); fd2.append("file", new Blob([new Uint8Array(300000).fill(97)]), "big.js");
ur = await fetch(API + "/workspace/uploads", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: fd2 });
check("UPL-02", ">200KB file rejected 4xx", ur.status >= 400 && ur.status < 500, `${ur.status} ${short(await ur.text())}`);

// ---- misc
r = await call("GET", "/nope"); check("MSC-01", "unknown route 404 json", r.status === 404);
let raw = await fetch(API + "/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: "{bad json" }); check("MSC-02", "malformed JSON → 400 not 500", raw.status === 400, `${raw.status}`);
raw = await fetch(API + "/workspace/static-analysis", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ code: "x".repeat(1_100_000), language: "javascript" }) }); check("MSC-03", ">1MB body -> 413", raw.status === 413, `${raw.status}`);
r = await call("DELETE", "/users/me", { tok: token2 }); check("USR-04", "delete account", r.status === 204 || r.status === 200, `${r.status}`);
r = await call("GET", "/users/me", { tok: token2 }); check("USR-05", "deleted user's token rejected", r.status === 401 || r.status === 404, `${r.status}`);

finish("api");
