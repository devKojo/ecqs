// Runs the live-stack suites one after another and exits non-zero if any has a FAIL.
//   node e2e/run-all.mjs            api + dynamic + static   (~5 min, no LLM calls)
//   node e2e/run-all.mjs --ai       also the AI refactor/comparison suite (~10 min, uses LLM quota)
//   node e2e/run-all.mjs api static run only the named suites
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const withAi = args.includes("--ai");
const named = args.filter((a) => !a.startsWith("--"));
const suites = named.length ? named : ["api", "dynamic", "static", "iso", ...(withAi ? ["ai"] : [])];

let failed = 0;
for (const suite of suites) {
  console.log(`\n=== ${suite} ===`);
  const r = spawnSync(process.execPath, [path.join(dir, `${suite}.mjs`)], { stdio: "inherit", env: process.env });
  if (r.status !== 0) failed++;
}
console.log(failed ? `\n${failed} suite(s) FAILED` : "\nAll suites passed");
process.exit(failed ? 1 : 0);
