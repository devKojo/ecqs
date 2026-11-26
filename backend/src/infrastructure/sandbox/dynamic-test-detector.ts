export type DynamicTestState =
  | "PASS"
  | "FAIL"
  | "TIMEOUT"
  | "OOM"
  | "INSTALL_FAILED"
  | "ERROR"
  | "NOT_DETECTED"
  | "NOT_SUPPORTED";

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
# Maps a test command's exit status to a state. 137 is SIGKILL, which in this memory-capped container means the
# kernel's OOM killer ended the run - not a failing test, so it must not be scored as one.
report_tests() {
  rc=$1
  if [ $rc -eq 0 ]; then
    echo "TEST_STATE:PASS"
  elif [ $rc -eq 137 ]; then
    echo "TEST_STATE:OOM"
    echo "REASON:the test run was killed, most likely for exceeding the sandbox memory limit"
  else
    echo "TEST_STATE:FAIL"
  fi
}

cp -r /workspace-ro /workspace/repo
cd /workspace/repo

if [ -f package.json ]; then
  echo "ECOSYSTEM:node"
  npm ci --no-audit --no-fund || npm install --no-audit --no-fund
  INSTALL_RC=$?
  if [ $INSTALL_RC -ne 0 ]; then
    echo "TEST_STATE:INSTALL_FAILED"
    echo "REASON:npm install failed (exit $INSTALL_RC)"
    exit 0
  fi
  npm test --if-present
  report_tests $?
  exit 0
fi

if [ -f pyproject.toml ] || [ -f pytest.ini ] || [ -f setup.cfg ]; then
  echo "ECOSYSTEM:python"
  pip install -q pytest
  INSTALL_RC=$?
  if [ $INSTALL_RC -ne 0 ]; then
    echo "TEST_STATE:INSTALL_FAILED"
    echo "REASON:pip install failed (exit $INSTALL_RC)"
    exit 0
  fi
  pytest -q
  report_tests $?
  exit 0
fi

if [ -f pom.xml ]; then
  echo "ECOSYSTEM:maven"
  if command -v mvn >/dev/null 2>&1; then
    mvn -q -B test
    report_tests $?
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
    report_tests $?
  else
    echo "TEST_STATE:NOT_SUPPORTED"
    echo "REASON:no ./gradlew wrapper present in this repository"
  fi
  exit 0
fi

if [ -f go.mod ]; then
  echo "ECOSYSTEM:go"
  go test ./...
  report_tests $?
  exit 0
fi

echo "TEST_STATE:NOT_DETECTED"
echo "REASON:no recognized test configuration found"
`;

const ECOSYSTEM_LINE = /^ECOSYSTEM:(.+)$/m;
const STATE_LINE = /^TEST_STATE:(PASS|FAIL|TIMEOUT|OOM|INSTALL_FAILED|NOT_DETECTED|NOT_SUPPORTED)$/m;
const REASON_LINE = /^REASON:(.+)$/m;

export const TIMEOUT_REASON = "the test run exceeded the sandbox time limit";
const OOM_REASON = "the test run was killed, most likely for exceeding the sandbox memory limit";

export function parseDynamicTestOutput(raw: string, timedOut: boolean, exitCode: number | null): DynamicTestResult {
  const ecosystem = ECOSYSTEM_LINE.exec(raw)?.[1]?.trim() ?? null;
  const markedState = STATE_LINE.exec(raw)?.[1] as DynamicTestState | undefined;
  const markedReason = REASON_LINE.exec(raw)?.[1]?.trim() ?? null;

  if (timedOut) return { ecosystem, state: "TIMEOUT", reason: TIMEOUT_REASON, exitCode, output: raw };
  // The whole script was SIGKILLed before it could print a marker, so there is no state line at all.
  if (!markedState && exitCode === 137) return { ecosystem, state: "OOM", reason: OOM_REASON, exitCode, output: raw };

  return { ecosystem, state: markedState ?? "NOT_DETECTED", reason: markedReason, exitCode, output: raw };
}
