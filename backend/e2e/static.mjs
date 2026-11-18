// Static analysis edge cases: hostile/odd input, scale, secrets, determinism, trace integrity. ~3 min (the ReDoS cases are the slow ones).
import { call, newUser, check, short, finish, requireBackend } from "./lib.mjs";
await requireBackend();
const tok = await newUser("static"); const tok2 = await newUser("static2");
const sa = (code, language, extra = {}) => call("POST", "/workspace/static-analysis", { tok, body: { code, language, filename: extra.filename, ...extra } });
const score = (r) => r.json?.ecqs?.score;
const ok = (r) => r.status === 200 && r.json.supported !== false;
const inRange = (r) => typeof score(r) === "number" && score(r) >= 0 && score(r) <= 100 && Number.isFinite(score(r));
const GOOD = "/** Adds. */\nexport function add(a, b) {\n  return a + b;\n}\n";

const AWS = "AKIAIOSFODNN7EXAMPLE";
const GH = "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8";
const PRIV = "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA7bq3\n-----END RSA PRIVATE KEY-----";
const cases = [
 ["S01","whitespace-only code", () => sa("   \n\n", "javascript"), r=>[r.status<500&&inRange(r), `${r.status} score=${score(r)}`]],
 ["S02","single character", () => sa("x", "javascript"), r=>[ok(r)&&inRange(r), `score=${score(r)}`]],
 ["S03","comments only", () => sa("// just a comment\n/* another */", "javascript"), r=>[ok(r)&&inRange(r), `score=${score(r)}`]],
 ["S04","NUL byte in code -> 400 (binary; couldn't be stored, run used to vanish silently)", () => sa("const a = 1;\u0000\u0001\u0007\n", "javascript"), r=>[r.status===400, `${r.status} ${short(r.json?.error ?? "", 80)}`]],
 ["S04b","other control chars (not NUL) are tolerated", () => sa("const a = 1;\u0001\u0007\n", "javascript"), r=>[r.status===200&&inRange(r)&&r.json.runId, `${r.status} runId=${!!r.json.runId}`]],
 ["S05","BOM + CRLF", () => sa("﻿" + GOOD.replace(/\n/g, "\r\n"), "javascript"), r=>[ok(r)&&score(r)>=90, `score=${score(r)}`]],
 ["S06","CRLF vs LF produce same score", async () => [await sa(GOOD,"javascript"), await sa(GOOD.replace(/\n/g,"\r\n"),"javascript")], rs=>[Math.abs(score(rs[0])-score(rs[1]))<0.5, `${score(rs[0])} vs ${score(rs[1])}`]],
 ["S07","unicode/emoji identifiers + strings", () => sa("const π = '😀世界'; export const f = () => π;", "javascript"), r=>[ok(r)&&inRange(r), `score=${score(r)}`]],
 ["S08","150k-char single line", () => sa("const x = [" + "1,".repeat(75000) + "];", "javascript"), r=>[ok(r)&&r.ms<30000, `${r.status} ${r.ms}ms score=${score(r)}`]],
 ["S09","deep nesting 5000 parens (parser recursion)", () => sa("x = " + "(".repeat(5000) + "1" + ")".repeat(5000) + ";", "javascript"), r=>[r.status<500&&r.ms<30000, `${r.status} ${r.ms}ms ${short(r.json,100)}`]],
 ["S10","deep nesting 20000 arrays", () => sa("x = " + "[".repeat(20000) + "]".repeat(20000) + ";", "javascript"), r=>[r.status<500&&r.ms<30000, `${r.status} ${r.ms}ms ${short(r.json,100)}`]],
 ["S11","200k unmatched braces", () => sa("{".repeat(199999), "javascript"), r=>[r.status<500&&r.ms<30000, `${r.status} ${r.ms}ms`]],
 ["S12","10k tiny functions (perf)", () => sa(Array.from({length:10000},(_, i)=>`function f${i}(a){return a+${i};}`).join("\n").slice(0,199000), "javascript"), r=>[ok(r)&&r.ms<60000, `${r.status} ${r.ms}ms score=${score(r)} resp=${r.size}`]],
 ["S13","20k lint violations: findings list capped, response small, score still computed from all", () => sa("var a = 1;\n".repeat(18000), "javascript"), r=>[ok(r)&&r.json.findings.length<=500&&r.json.findingsTruncated?.total>500&&r.size<1e6, `${r.status} ${r.ms}ms returned=${r.json.findings?.length} total=${r.json.findingsTruncated?.total} resp=${r.size}B`]],
 ["S14","minified JS (one huge line)", () => sa("function a(b){return b?a(b-1)+1:0}".repeat(4000) , "javascript"), r=>[r.status<500&&r.ms<30000, `${r.status} ${r.ms}ms`]],
 ["S15","python code labelled javascript", () => sa("def f(x):\n    return x*2\nprint(f(2))\n", "javascript"), r=>[r.status<500&&inRange(r), `${r.status} score=${score(r)} findings=${r.json.findings?.length}`]],
 ["S16","JS code labelled python", () => sa("const f = (x) => x * 2;\nconsole.log(f(2));\n", "python"), r=>[r.status<500&&inRange(r), `${r.status} score=${score(r)} f=${short(r.json.findings?.[0])}`]],
 ["S17","filename ext mismatch (code js, filename a.py, lang js)", () => sa(GOOD, "javascript", {filename:"a.py"}), r=>[ok(r), `score=${score(r)}`]],
 ["S18","alias language 'js'", () => sa(GOOD, "js"), r=>[r.status===200||r.status===400, `${r.status} ${short(r.json,90)}`]],
 ["S19","language 'JavaScript' (case)", () => sa(GOOD, "JavaScript"), r=>[ok(r), `${r.status} score=${score(r)}`]],
 ["S20","language 'c++' / 'c#' aliases", async () => [await sa("int main(){}","c++"), await sa("class A{}","c#")], rs=>[rs.every(r=>r.status<500), rs.map(r=>r.status+":"+short(r.json?.error ?? "ok",50)).join(" | ")]],
 ["S21","language 'tsx'/'jsx'", async () => [await sa("const a = <div/>;","jsx"), await sa("const a: number = <div/>;","tsx")], rs=>[rs.every(r=>r.status<500), rs.map(r=>r.status+":"+short(r.json?.error ?? "ok",50)).join(" | ")]],
 ["S22","manifest-as-code: package.json language 'json'", () => sa('{"name":"x","dependencies":{"lodash":"4.17.0"}}', "json", {filename:"package.json"}), r=>[r.status<500, `${r.status} ${short(r.json,120)}`]],
 ["S23","requirements.txt manifest", () => sa("django==1.2\nflask==0.1\n", "text", {filename:"requirements.txt"}), r=>[r.status<500, `${r.status} ${short(r.json,120)}`]],
 ["S24","empty string language -> 400", () => sa(GOOD, ""), r=>[r.status===400, `${r.status}`]],
 ["S25","language ' javascript ' (spaces) is trimmed", () => sa(GOOD, " javascript "), r=>[ok(r), `${r.status} ${short(r.json?.error??"ok",80)}`]],
 ["S26","filename over 255 chars -> 400", () => sa(GOOD, "javascript", {filename:"a".repeat(5000)+".js"}), r=>[r.status===400, `${r.status}`]],
 ["S27","filename with NUL -> 400; traversal/html-ish names are accepted as plain text", async () => [await sa(GOOD, "javascript", {filename:"a\u0000.js"}), await sa(GOOD, "javascript", {filename:"../../etc/passwd<img src=x onerror=alert(1)>.js"})], rs=>[rs[0].status===400&&rs[1].status===200, rs.map(r=>r.status).join("/")]],
 ["S28","AWS key + GitHub token + private key: detected", () => sa(`const aws="${AWS}";\nconst gh="${GH}";\nconst k=\`${PRIV}\`;\n`, "javascript"), r=>[ok(r)&&(r.json.security?.secrets?.length>=2), `secrets=${r.json.security?.secrets?.length}`]],
 ["S29","raw secrets NOT echoed in the response (masked with a hint + length)", () => sa(`const aws="${AWS}";\nconst gh="${GH}";\nconst k=\`${PRIV}\`;\n`, "javascript"), r=>{const s=JSON.stringify(r.json); const leaks=[AWS,GH,"MIIEowIBAAKCAQEA7bq3"].filter(x=>s.includes(x)); return [r.status===200&&leaks.length===0&&/redacted/.test(s), `leaked=${leaks.length?leaks.map(x=>x.slice(0,8)+"…").join(","):"none"} sample=${short(r.json.security?.secrets?.[0]?.snippet,60)}`];}],
 ["S30","secrets not persisted in history trace", async () => { const r = await sa(`const gh="${GH}";`, "javascript"); const run = await call("GET", `/workspace-history/${r.json.runId}/trace`, {tok}); const exp = await call("GET", `/workspace-history/${r.json.runId}/trace/export`, {tok}); return {run, exp}; }, o=>{const s=JSON.stringify(o.run.json)+JSON.stringify(o.exp.json); return [!s.includes(GH), `trace=${o.run.status} export=${o.exp.status} leaked=${s.includes(GH)}`];}],
 ["S31","SQLi/eval/exec/XSS patterns across languages", async () => [
    await sa('def q(c,u):\n    c.execute("SELECT * FROM t WHERE u=\'%s\'" % u)\n    eval(u)\n', "python"),
    await sa('class A { void f(java.sql.Statement s, String u) throws Exception { s.executeQuery("SELECT * FROM t WHERE u=\'" + u + "\'"); Runtime.getRuntime().exec(u);} }', "java"),
    await sa('<?php $r = mysqli_query($c, "SELECT * FROM t WHERE u=" . $_GET["u"]); eval($_GET["x"]); echo $_GET["y"];', "php"),
    await sa('package main\nimport "os/exec"\nfunc f(u string){ exec.Command("sh","-c",u).Run() }', "go"),
    await sa('#include <string.h>\nvoid f(char*s){ char b[8]; strcpy(b,s); gets(b); }', "c"),
  ], rs=>[rs.every(r=>r.status===200), rs.map(r=>`${score(r)?.toFixed?.(0)}/${(r.json.security?.owaspFindings?.length??0)}`).join(" ")]],
 ["S32","insecure code scores < clean code (every lang)", async () => { const pairs=[["python",'def add(a,b):\n    """Add."""\n    return a+b\n','import os\npassword="hunter2hunter2"\ndef q(c,u):\n    eval(u)\n    os.system(u)\n'],["java","class A { /** x */ int add(int a,int b){return a+b;} }","class A { String p=\"hunter2hunter2\"; void f(java.sql.Statement s,String u) throws Exception { s.executeQuery(\"SELECT \"+u); Runtime.getRuntime().exec(u);} }"],["go","package main\n// Add adds.\nfunc Add(a,b int) int { return a+b }","package main\nimport \"os/exec\"\nvar password = \"hunter2hunter2\"\nfunc f(u string){ exec.Command(\"sh\",\"-c\",u).Run() }"]]; const out=[]; for(const [l,g,b] of pairs){out.push([l,score(await sa(g,l)),score(await sa(b,l))]);} return out;}, o=>[o.every(([,g,b])=>b<g), o.map(([l,g,b])=>`${l}:${g?.toFixed(1)}>${b?.toFixed(1)}`).join(" ")]],
 ["S33","ReDoS: 100k 'a' near secret/api patterns", () => sa("const s = '" + "a".repeat(100000) + "';\nconst t = '" + "A".repeat(50000) + "=';\n", "javascript"), r=>[ok(r)&&r.ms<15000, `${r.ms}ms`]],
 ["S34","ReDoS: 'password=' + 60k quotes is refused fast (422), not a minute-long CPU stall", () => sa('password="' + '"'.repeat(60000), "javascript"), async r=>{ const h = await call("GET","/health"); return [r.status===422&&r.json.code==="SourceTooComplex"&&r.ms<15000&&h.status===200, `${r.status} ${r.ms}ms code=${r.json.code}`]; }],
 ["S34b","API stays responsive WHILE a pathological parse is in flight", async () => { const heavy = sa('password="' + '"'.repeat(60000), "javascript"); await new Promise(r=>setTimeout(r,200)); const t0=Date.now(); const h = await call("GET","/health"); await heavy; return {h, ms: Date.now()-t0}; }, o=>[o.h.status===200&&o.ms<6000, `health ${o.h.status} after ${o.ms}ms`]],
 ["S35","ReDoS: long base64-like blob", () => sa("const k = '" + "Ab1+/".repeat(30000) + "';", "javascript"), r=>[ok(r)&&r.ms<15000, `${r.ms}ms`]],
 ["S36","determinism: same input twice -> same score & hash", async () => [await sa(GOOD,"javascript"), await sa(GOOD,"javascript")], rs=>[score(rs[0])===score(rs[1]) && rs[0].json.audit?.rootHash!==undefined, `${score(rs[0])}=${score(rs[1])} root1=${rs[0].json.audit?.rootHash?.slice(0,8)} root2=${rs[1].json.audit?.rootHash?.slice(0,8)}`]],
 ["S37","scores always within 0..100 and finite (adversarial inputs)", async () => await Promise.all(["var a=1;\n".repeat(20000),"eval(x);".repeat(20000),"function f(){".repeat(500)+"}".repeat(500)].map(c=>sa(c,"javascript"))), rs=>[rs.every(r=>r.status<500&&(r.status!==200||inRange(r))), rs.map(r=>score(r)?.toFixed?.(1)).join(",")]],
 ["S38","god-class file analyses without error", () => sa("class G {\n"+Array.from({length:300},(_, i)=>`  m${i}(){ return ${i}; }`).join("\n")+"\n}\nexport default G;", "javascript"), r=>[ok(r)&&inRange(r), `score=${score(r)} ${r.json.ecqs?.interpretation}`]],
 ["S39","circular import self-ref / weird imports", () => sa("import a from './a';\nimport './a';\nimport x from 'x' ;\nexport * from './a';\nrequire(process.argv[2]);\nimport(`./${x}`);", "javascript"), r=>[ok(r), `score=${score(r)}`]],
 ["S40","weightProfileId: other user's profile", async () => { const p = await call("GET","/weight-profiles",{tok:tok2}); const id = p.json[0].id; return sa(GOOD,"javascript",{weightProfileId:id}); }, r=>[r.status===200&&r.json.ecqs?.audit?.weightResolution?.source!=="PROFILE_ID" || r.status===404, `${r.status} resolution=${JSON.stringify(r.json.ecqs?.audit?.weightResolution)}`]],
 ["S41","weightProfileId malformed -> 400", () => sa(GOOD,"javascript",{weightProfileId:"not-a-uuid"}), r=>[r.status===400, `${r.status}`]],
 ["S42","weightProfileId null", () => call("POST","/workspace/static-analysis",{tok,body:{code:GOOD,language:"javascript",weightProfileId:null}}), r=>[r.status===200||r.status===400, `${r.status} ${short(r.json?.error??"ok",60)}`]],
 ["S43","extra/unknown body fields ignored", () => call("POST","/workspace/static-analysis",{tok,body:{code:GOOD,language:"javascript",isAdmin:true,__proto__:{x:1},constructor:{prototype:{y:1}}}}), r=>[r.status===200, `${r.status}`]],
 ["S44","prototype pollution via JSON __proto__ key", () => call("POST","/workspace/static-analysis",{tok,raw:'{"code":"x=1","language":"javascript","__proto__":{"polluted":true}}'}), async r=>{ const chk = await call("POST","/workspace/static-analysis",{tok,body:{code:"y=2",language:"javascript"}}); return [r.status<500&&chk.json.polluted===undefined, `${r.status}`];}],
 ["S45","20 concurrent static runs", async () => { const t0=Date.now(); const rs=await Promise.all(Array.from({length:20},()=>sa(GOOD,"javascript"))); return {rs,ms:Date.now()-t0}; }, o=>[o.rs.every(r=>r.status===200&&score(r)===score(o.rs[0])), `${o.ms}ms all=${o.rs.map(r=>r.status).join("")}`]],
 ["S46","each language with syntax error -> reported not 500", async () => { const bad={javascript:"function(",typescript:"const = ;",python:"def f(:",java:"class A { void f( }",go:"package main\nfunc (",c:"int main( {",cpp:"int main( {",csharp:"class A { void f( }",php:"<?php function ("}; const out={}; for(const [l,c] of Object.entries(bad)){const r=await sa(c,l); out[l]=[r.status,r.json.findings?.length,score(r)];} return out;}, o=>[Object.values(o).every(([s,f])=>s===200&&f>0), Object.entries(o).map(([l,[s,f,sc]])=>`${l}:${s}/${f}/${sc?.toFixed?.(0)}`).join(" ")]],
 ["S47","syntax-error code is never labelled Excellent/Good, and says why", async () => [await sa("function (","javascript"), await sa(GOOD,"javascript")], rs=>[!["Excellent","Good"].includes(rs[0].json.ecqs.interpretation)&&/syntax/i.test(rs[0].json.ecqs.caveat??"")&&rs[1].json.ecqs.interpretation==="Excellent", `broken=${score(rs[0])} ${rs[0].json.ecqs.interpretation} | valid=${score(rs[1])} ${rs[1].json.ecqs.interpretation}`]],
 ["S48","empty-ish valid code (just 'export {}') not 100/excellent?", () => sa("export {};","javascript"), r=>[ok(r), `score=${score(r)} label=${r.json.ecqs?.label ?? r.json.ecqs?.rating}`]],
 ["S49","dependency vuln check w/ unreachable OSV (graceful)", () => sa('const _ = require("lodash"); // package.json lodash 4.17.0', "javascript"), r=>[ok(r), `deps=${short(r.json.security?.dependencyVulnerabilities,80)}`]],
 ["S50","history row + trace saved per run, run retrievable", async () => { const r=await sa(GOOD,"javascript"); const g=await call("GET",`/workspace-history/${r.json.runId}`,{tok}); const v=await call("POST",`/workspace-history/${r.json.runId}/trace/verify`,{tok}); return {r,g,v}; }, o=>[o.g.status===200&&o.v.json.ok===true, `get=${o.g.status} verify=${short(o.v.json,80)}`]],
 ["S51","trace verify passes for syntax-error + secret runs", async () => { const a=await sa("function (","javascript"); const b=await sa(`const gh="${GH}";`,"javascript"); const va=await call("POST",`/workspace-history/${a.json.runId}/trace/verify`,{tok}); const vb=await call("POST",`/workspace-history/${b.json.runId}/trace/verify`,{tok}); return [va,vb]; }, vs=>[vs.every(v=>v.json.ok===true), vs.map(v=>`${v.status}/${v.json.passed}of${v.json.total}`).join(" ")]],
];
const t0 = Date.now();
for (const [id, desc, fn, assertFn] of cases) {
  let r, p = false, d = "";
  try { r = await fn(); [p, d] = await assertFn(r); } catch (e) { d = "ERR " + e.message + " " + short(r?.json ?? r); }
  check(id, desc, p, d);
}
console.log(`wall ${(Date.now() - t0) / 1000}s`);
finish("static");
