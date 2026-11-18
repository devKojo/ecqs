// Dynamic analysis (sandboxed execution) edge cases. Needs the backend + Docker. ~70 s.
import { call, newUser, check, short, par, finish, requireBackend } from "./lib.mjs";
await requireBackend();
const tok = await newUser("dyn");
const dyn = (code, language, extra = {}) => call("POST", "/workspace/dynamic-analysis", { tok, body: { code, language, filename: "x." + language, ...extra } });
const ok = (r) => r.status === 200 && r.json.supported;

const cases = [
 ["D01","JS syntax error reported, not 500","function (", "javascript", r=>[ok(r)&&r.json.exitCode!==0&&/SyntaxError/.test(r.json.output), short(r.json.output,80)]],
 ["D02","JS uncaught throw -> exit 1 + message","throw new Error('boom')","javascript", r=>[ok(r)&&r.json.exitCode===1&&/boom/.test(r.json.output), short(r.json.output,80)]],
 ["D03","process.exit(7) -> exitCode 7","process.exit(7)","javascript", r=>[ok(r)&&r.json.exitCode===7, `exit=${r.json.exitCode}`]],
 ["D04","infinite loop -> timedOut, bounded time","while(true){}","javascript", r=>[ok(r)&&r.json.timedOut===true&&r.ms<60000, `timedOut=${r.json.timedOut} ${r.ms}ms exit=${r.json.exitCode}`]],
 ["D05","infinite output flood -> output capped + timedOut","while(true)console.log('x'.repeat(100))","javascript", r=>[ok(r)&&r.json.output.length<=10200&&r.json.timedOut, `len=${r.json.output.length} ${r.ms}ms`]],
 ["D06","5MB single write -> truncated","process.stdout.write('A'.repeat(5e6))","javascript", r=>[ok(r)&&r.json.output.length<=10200, `len=${r.json.output.length} resp=${r.size}`]],
 ["D07","memory bomb (>512MB) contained and reported as a kill, not a timeout","const a=[];for(;;)a.push(Buffer.alloc(50e6,1))","javascript", r=>[ok(r)&&r.json.exitCode===137&&r.json.timedOut===false&&/memory limit/.test(r.json.output)&&r.ms<60000, `exit=${r.json.exitCode} timedOut=${r.json.timedOut} ${r.ms}ms ${short(r.json.output,90)}`]],
 ["D08","python fork bomb contained by pids limit","import os\nfor i in range(5000):\n    try:\n        if os.fork()==0:\n            import time; time.sleep(20); os._exit(0)\n    except OSError as e:\n        print('fork failed at',i,e); break","python", r=>[ok(r)&&/fork failed/.test(r.json.output), `${short(r.json.output,100)} ${r.ms}ms`]],
 ["D09","network egress blocked","fetch('http://example.com').then(r=>console.log('REACHED',r.status)).catch(e=>console.log('BLOCKED',e.cause?.code||e.message))","javascript", r=>[ok(r)&&/BLOCKED/.test(r.json.output)&&!/REACHED/.test(r.json.output), short(r.json.output,80)]],
 ["D10","no app secrets in env","console.log(Object.keys(process.env).join(','))","javascript", r=>[ok(r)&&!/LLM_API_KEY|JWT_SECRET|DATABASE_URL|AWS|REDIS/.test(r.json.output), short(r.json.output,160)]],
 ["D11","rootfs read-only (write /etc)","try{require('fs').writeFileSync('/etc/pwned','x');console.log('WROTE')}catch(e){console.log('DENIED',e.code)}","javascript", r=>[ok(r)&&/DENIED/.test(r.json.output), short(r.json.output)]],
 ["D12","tmpfs fill (>64MB) -> ENOSPC not host disk","const fs=require('fs');try{for(let i=0;i<200;i++)fs.appendFileSync('big',Buffer.alloc(1e6))}catch(e){console.log('STOPPED',e.code)}","javascript", r=>[ok(r)&&/ENOSPC/.test(r.json.output), short(r.json.output)]],
 ["D13","python input() on no stdin doesn't hang","try:\n    input()\nexcept EOFError:\n    print('EOF')","python", r=>[ok(r)&&r.ms<15000&&!r.json.timedOut, `${short(r.json.output)} ${r.ms}ms timedOut=${r.json.timedOut}`]],
 ["D14","whitespace-only code","   \n\t ","javascript", r=>[ok(r)&&r.json.exitCode===0, `exit=${r.json.exitCode}`]],
 ["D15","language case-insensitive 'JavaScript'","console.log('hi')","JavaScript", r=>[ok(r)&&/hi/.test(r.json.output), short(r.json)]],
 ["D16","language with trailing space 'javascript ' is trimmed","console.log('hi')","javascript ", r=>[ok(r)&&/hi/.test(r.json.output), `${r.status} supported=${r.json.supported}`]],
 ["D17","unsupported language 'ruby'","puts 1","ruby", r=>[r.status===400||(r.status===200&&r.json.supported===false), `${r.status} supported=${r.json.supported}`]],
 ["D18","shell metacharacters & heredoc terminators survive","console.log(`$(id) \\`id\\` EOF ' \" ; && | > <`)\n","javascript", r=>[ok(r)&&r.json.output.includes("$(id)")&&!/uid=/.test(r.json.output), short(r.json.output)]],
 ["D19","unicode/emoji/CJK output","console.log('h\u00e9llo \u4e16\u754c \ud83d\ude00')","javascript", r=>[ok(r)&&/\u4e16\u754c/.test(r.json.output)&&/\ud83d\ude00/.test(r.json.output), short(r.json.output)]],
 ["D20","CRLF line endings + BOM","\ufeffconsole.log('a');\r\nconsole.log('b');\r\n","javascript", r=>[ok(r)&&r.json.exitCode===0, `exit=${r.json.exitCode} ${short(r.json.output)}`]],
 ["D21","invalid UTF-8 output bytes","process.stdout.write(Buffer.from([0xff,0xfe,0x41]))","javascript", r=>[ok(r)&&r.status===200, JSON.stringify(r.json.output)]],
 ["D22","no docker socket in sandbox","const fs=require('fs');console.log('uid='+process.getuid(),'sock='+fs.existsSync('/var/run/docker.sock'))","javascript", r=>[ok(r)&&/sock=false/.test(r.json.output), short(r.json.output)]],
 ["D23","cannot see host/shared mounts","const fs=require('fs');for(const p of ['/host','/mnt/c','/workspace-ro'])console.log(p,fs.existsSync(p))","javascript", r=>[ok(r)&&!/ true/.test(r.json.output), short(r.json.output)]],
 ["D24","sleep 40s hits snippet timeout (30s)","import time\nprint('start',flush=True)\ntime.sleep(40)","python", r=>[ok(r)&&r.json.timedOut&&/start/.test(r.json.output)&&r.ms<50000, `timedOut=${r.json.timedOut} ${r.ms}ms out=${short(r.json.output,60)}`]],
 ["D25","self SIGKILL -> exit 137 reported, not as a timeout","process.kill(process.pid,'SIGKILL')","javascript", r=>[ok(r)&&r.json.exitCode===137&&r.json.timedOut===false, `exit=${r.json.exitCode} timedOut=${r.json.timedOut}`]],
 ["D26","TypeScript type error still runs (tsx doesn't type-check)","const x: number = 'a' as any; console.log(typeof x)","typescript", r=>[ok(r)&&/string/.test(r.json.output), short(r.json.output)]],
 ["D27","TypeScript syntax error","const = ;","typescript", r=>[ok(r)&&r.json.exitCode!==0, `exit=${r.json.exitCode}`]],
 ["D28","Java: non-matching public class name works","public class Whatever { public static void main(String[] a){ System.out.println(\"ok\"); } }","java", r=>[ok(r)&&/ok/.test(r.json.output), short(r.json.output)]],
 ["D29","Java: compile error","public class A { void f( }","java", r=>[ok(r)&&r.json.exitCode!==0&&/error/i.test(r.json.output), short(r.json.output,80)]],
 ["D30","Java: no main method","class A {}","java", r=>[ok(r)&&r.json.exitCode!==0, short(r.json.output,100)]],
 ["D31","Java: package declaration","package com.x;\npublic class A { public static void main(String[] a){ System.out.println(\"pk\"); } }","java", r=>[ok(r)&&/pk/.test(r.json.output), short(r.json.output,100)]],
 ["D32","C: compile error","int main( { return 0 }","c", r=>[ok(r)&&r.json.exitCode!==0&&/error/.test(r.json.output), short(r.json.output,80)]],
 ["D33","C: segfault","#include <stdlib.h>\nint main(){ int *p=0; *p=1; return 0; }","c", r=>[ok(r)&&r.json.exitCode===139, `exit=${r.json.exitCode}`]],
 ["D34","C: infinite loop timeout","int main(){ for(;;){} }","c", r=>[ok(r)&&r.json.timedOut, `timedOut=${r.json.timedOut} ${r.ms}ms`]],
 ["D35","C++ hello","#include <iostream>\nint main(){ std::cout<<\"cpp ok\"; }","cpp", r=>[ok(r)&&/cpp ok/.test(r.json.output), short(r.json.output)]],
 ["D36","Go: package not main","package foo\nfunc F(){}","go", r=>[ok(r)&&r.json.exitCode!==0, short(r.json.output,100)]],
 ["D37","Go: unused import compile error","package main\nimport \"os\"\nfunc main(){}","go", r=>[ok(r)&&r.json.exitCode!==0&&/not used/.test(r.json.output), short(r.json.output,100)]],
 ["D38","Go: hello","package main\nimport \"fmt\"\nfunc main(){ fmt.Println(\"go ok\") }","go", r=>[ok(r)&&/go ok/.test(r.json.output), short(r.json.output)+` ${r.ms}ms`]],
 ["D39","PHP without <?php tag","echo 'x';","php", r=>[ok(r)&&r.json.exitCode===0, short(r.json.output)]],
 ["D40","PHP with tag + fatal","<?php undefined_fn();","php", r=>[ok(r)&&r.json.exitCode!==0, short(r.json.output,100)]],
 ["D41","C#: console app","System.Console.WriteLine(\"cs ok\");","csharp", r=>[ok(r)&&/cs ok/.test(r.json.output), `${r.status} exit=${r.json.exitCode} ${short(r.json.output,120)} ${r.ms}ms`], "dotnet needs a named mutex that the read-only rootfs blocks (NuGet-Migrations); not root-caused"],
 ["D42","~200,000-char valid JS accepted","//"+"a".repeat(199960)+"\nconsole.log(1)","javascript", r=>[ok(r)&&r.json.exitCode===0, `exit=${r.json.exitCode} ${r.ms}ms ${short(r.json.output,60)}`]],
 ["D43","many-line source (176k chars) runs","console.log(1);\n".repeat(11000),"javascript", r=>[ok(r)&&r.json.exitCode===0, `${r.status} exit=${r.json.exitCode} len=${r.json.output?.length}`]],
 ["D44","unicode identifiers","const \u03c0 = 3.14; console.log(\u03c0)","javascript", r=>[ok(r)&&/3.14/.test(r.json.output), short(r.json.output)]],
 ["D45","NUL byte in source -> 400 (binary; can't be stored)","console.log('a')\u0000","javascript", r=>[r.status===400, `${r.status} ${short(r.json.error,90)}`]],
 ["D46","stderr+stdout both captured","console.error('E');console.log('O')","javascript", r=>[ok(r)&&/E/.test(r.json.output)&&/O/.test(r.json.output), short(r.json.output)]],
 ["D47","child process CPU hog contained","require('child_process').execSync('yes > /dev/null & sleep 2; kill %1; echo done')","javascript", r=>[ok(r), `exit=${r.json.exitCode} ${short(r.json.output,80)}`]],
 ["D48","exhaust file descriptors","let n=0;try{for(;n<2000000;n++)require('fs').openSync('/dev/null','r')}catch(e){console.log('stopped',e.code)}","javascript", r=>[ok(r), short(r.json.output)]],
];
const heavy = new Set(["D04","D05","D07","D24","D34"]);
const t0=Date.now();
const heavyCases = cases.filter(c=>heavy.has(c[0])); const light = cases.filter(c=>!heavy.has(c[0]));
const run = async (c) => { const r = await dyn(c[2], c[3]); let p=false,d=""; try{[p,d]=c[4](r)}catch(e){d="assert-err "+e.message+" "+short(r.json)} check(c[0],c[1],p,d+` [${r.status}]`,{known:c[5]}); };
await Promise.all([par(heavyCases,5,run), par(light,4,run)]);
const conc = await Promise.all(Array.from({length:8},(_, i)=>dyn(`console.log(${i}*2)`,"javascript")));
check("D50","8 concurrent runs all correct & isolated", conc.every((r,i)=>ok(r)&&r.json.output.trim()===String(i*2)), conc.map(r=>r.json.output?.trim()).join(",")+` ${Math.max(...conc.map(r=>r.ms))}ms max`);
for (const [id,body] of [["D51",{code:123,language:"javascript"}],["D52",{code:null,language:"javascript"}],["D53",{code:["a"],language:"javascript"}],["D54",{code:"1",language:""}],["D55",{code:"1"}],["D56",{language:"javascript"}],["D57",{code:"1",language:["js"]}]]) {
  const r = await call("POST","/workspace/dynamic-analysis",{tok,body}); check(id,`invalid body ${JSON.stringify(body).slice(0,50)} -> 400`, r.status===400, `${r.status} ${short(r.json,80)}`);
}
const h = await call("GET","/workspace-history",{tok}); const dynRows=h.json.filter(x=>x.kind==="dynamic");
check("D58","dynamic runs saved to history", dynRows.length>=40, `dynamic rows=${dynRows.length}`);
const unsupportedSaved = h.json.some(x=>x.sourceAFilename==="x.ruby"); check("D59","unsupported-language 'run' not recorded as a run", !unsupportedSaved, `saved=${unsupportedSaved}`);
try {
  const { execSync } = await import("node:child_process");
  const left = execSync("docker ps -a --filter ancestor=ecqs-dynamic-sandbox:3 --filter status=exited --filter status=created --filter status=running -q", { encoding: "utf8" }).trim().split(/\s+/).filter(Boolean).length;
  check("D60", "no sandbox containers left behind", left === 0, `leftover=${left}`);
} catch { console.log("SKIP D60 (docker CLI not available)"); }
console.log(`wall ${(Date.now()-t0)/1000}s`);
finish("dynamic");
