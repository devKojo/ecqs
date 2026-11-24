// Counts running sandbox containers. Run before and after a dynamic/soak test; the count must return to its baseline
// (leaked containers = failure per perf/SLAs.md). Container image name comes from backend/src/infrastructure/sandbox.
//   node perf/check-containers.mjs
import { execFileSync } from "node:child_process";

const image = process.env.SANDBOX_IMAGE_PREFIX || "ecqs-dynamic-sandbox";
const out = execFileSync("docker", ["ps", "--format", "{{.ID}} {{.Image}} {{.RunningFor}}"], { encoding: "utf8" });
const rows = out.split("\n").filter((l) => l.includes(image));
console.log(`${rows.length} running container(s) from ${image}*`);
rows.forEach((r) => console.log("  " + r));
process.exit(rows.length === 0 ? 0 : 1);
