export type DynamicTestState = "PASS" | "FAIL" | "TIMEOUT" | "NOT_DETECTED" | "NOT_SUPPORTED";

export interface DynamicTestResult {
  ecosystem: string | null;
  state: DynamicTestState;
  reason: string | null;
  exitCode: number | null;
  output: string;
}

// Runs entirely inside the sandbox container. The acquired repo is
// bind-mounted read-only at /workspace-ro (the single-acquisition
// workspace stays immutable - see repo-acquisition.ts); this copies it into
// the container's own ephemeral writable layer before any install/test
// step, so `npm install`/`pip install`/etc. never touch the shared
// workspace. Detection order matches the spec: Node -> Python -> Maven ->
// Gradle (repo-provided ./gradlew only, no bundled system Gradle) -> Go.
// Emits a TEST_STATE marker every path, so NOT_DETECTED (no test config
// found at all) is never confused with FAIL (a real caller downstream
// decision, not a shell concern).
export const DYNAMIC_TEST_SCRIPT = `
cp -r /workspace-ro /workspace/repo
cd /workspace/repo

if [ -f package.json ]; then
  echo "ECOSYSTEM:node"
  npm ci --no-audit --no-fund || npm install --no-audit --no-fund
  if [ $? -ne 0 ]; then
    echo "TEST_STATE:NOT_SUPPORTED"
    echo "REASON:npm install failed"
    exit 0
  fi
  npm test --if-present
  if [ $? -eq 0 ]; then echo "TEST_STATE:PASS"; else echo "TEST_STATE:FAIL"; fi
  exit 0
fi

if [ -f pyproject.toml ] || [ -f pytest.ini ] || [ -f setup.cfg ]; then
  echo "ECOSYSTEM:python"
  pip install -q pytest >/dev/null 2>&1
  pytest -q
  if [ $? -eq 0 ]; then echo "TEST_STATE:PASS"; else echo "TEST_STATE:FAIL"; fi
  exit 0
fi

if [ -f pom.xml ]; then
  echo "ECOSYSTEM:maven"
  if command -v mvn >/dev/null 2>&1; then
    mvn -q -B test
    if [ $? -eq 0 ]; then echo "TEST_STATE:PASS"; else echo "TEST_STATE:FAIL"; fi
  else
    echo "TEST_STATE:NOT_SUPPORTED"
    echo "REASON:mvn is not available in this sandbox image"
  fi
  exit 0
fi

if [ -f build.gradle ] || [ -f build.gradle.kts ]; then
  echo "ECOSYSTEM:gradle"
  if [ -x ./gradlew ]; then
    ./gradlew test -q
    if [ $? -eq 0 ]; then echo "TEST_STATE:PASS"; else echo "TEST_STATE:FAIL"; fi
  else
    echo "TEST_STATE:NOT_SUPPORTED"
    echo "REASON:no ./gradlew wrapper present in this repository"
  fi
  exit 0
fi

if [ -f go.mod ]; then
  echo "ECOSYSTEM:go"
  go test ./...
  if [ $? -eq 0 ]; then echo "TEST_STATE:PASS"; else echo "TEST_STATE:FAIL"; fi
  exit 0
fi

echo "TEST_STATE:NOT_DETECTED"
echo "REASON:no recognized test configuration found"
`;

const ECOSYSTEM_LINE = /^ECOSYSTEM:(.+)$/m;
const STATE_LINE = /^TEST_STATE:(PASS|FAIL|TIMEOUT|NOT_DETECTED|NOT_SUPPORTED)$/m;
const REASON_LINE = /^REASON:(.+)$/m;

export function parseDynamicTestOutput(raw: string, timedOut: boolean, exitCode: number | null): DynamicTestResult {
  const ecosystem = ECOSYSTEM_LINE.exec(raw)?.[1]?.trim() ?? null;
  const reason = REASON_LINE.exec(raw)?.[1]?.trim() ?? null;
  const state: DynamicTestState = timedOut ? "TIMEOUT" : (STATE_LINE.exec(raw)?.[1] as DynamicTestState | undefined) ?? "NOT_DETECTED";

  return { ecosystem, state, reason, exitCode, output: raw };
}
