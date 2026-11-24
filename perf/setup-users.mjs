// Registers N throw-away users against a RUNNING backend and writes their JWTs to perf/users.json.
// Run before a k6 test (tokens last 1h). Raise AUTH_REGISTER_LIMIT on the backend first.
//   API=http://localhost:3000/api node perf/setup-users.mjs 50
import fs from "node:fs";

const API = process.env.API || "http://localhost:3000/api";
const n = Number(process.argv[2] || 20);
const run = Date.now();
const users = [];

for (let i = 0; i < n; i++) {
  const email = `perf.${run}.${i}@example.com`;
  const res = await fetch(`${API}/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ fullName: "Perf Tester", email, password: "Str0ng!Pass" }),
  });
  const json = await res.json().catch(() => ({}));
  if (!json.token) {
    console.error(`register ${i} failed (${res.status}): ${JSON.stringify(json).slice(0, 200)}`);
    process.exit(1);
  }
  users.push({ email, token: json.token });
}

fs.writeFileSync(new URL("./users.json", import.meta.url), JSON.stringify(users, null, 2));
console.log(`wrote ${users.length} users to perf/users.json`);
