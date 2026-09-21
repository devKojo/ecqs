import path from "node:path";
import { Writable } from "node:stream";
import Docker from "dockerode";

const docker = new Docker();

const SANDBOX_IMAGE = "ecqs-dynamic-sandbox:latest";
const SANDBOX_BUILD_CONTEXT = path.resolve(__dirname, "../../../sandbox");
const TIMEOUT_SECONDS = Number(process.env.SANDBOX_TIMEOUT_SECONDS) || 120;
const MEMORY_MB = Number(process.env.SANDBOX_MEMORY_MB) || 512;
const HANG_GRACE_MS = 15_000;

export interface SandboxRunResult {
  exitCode: number | null;
  output: string;
  durationMs: number;
  timedOut: boolean;
}

let imageReadyPromise: Promise<void> | null = null;

async function ensureImage(): Promise<void> {
  if (!imageReadyPromise) {
    imageReadyPromise = (async () => {
      const existing = await docker.listImages({
        filters: JSON.stringify({ reference: [SANDBOX_IMAGE] }),
      });
      if (existing.length > 0) return;

      const stream = await docker.buildImage(
        { context: SANDBOX_BUILD_CONTEXT, src: ["Dockerfile"] },
        { t: SANDBOX_IMAGE }
      );
      await new Promise<void>((resolve, reject) => {
        docker.modem.followProgress(stream, (err: Error | null) => (err ? reject(err) : resolve()));
      });
    })().catch((err) => {
      imageReadyPromise = null;
      throw err;
    });
  }
  return imageReadyPromise;
}

function truncate(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}\n...[truncated]` : text;
}

interface BindMount {
  /** Absolute path on the host. */
  hostPath: string;
  /** Absolute path inside the container. */
  containerPath: string;
  readOnly?: boolean;
}

interface RunOptions {
  env: Record<string, string>;
  script: string;
  outputLimit: number;
  /** Defaults to true. Set false for untrusted arbitrary code with no legitimate need for network access. */
  network?: boolean;
  /** Host directories to bind-mount into the container, e.g. a shared acquired-repo workspace. */
  mounts?: BindMount[];
}

async function runInSandbox({ env, script, outputLimit, network = true, mounts = [] }: RunOptions): Promise<SandboxRunResult> {
  await ensureImage();

  const container = await docker.createContainer({
    Image: SANDBOX_IMAGE,
    Cmd: ["timeout", `${TIMEOUT_SECONDS}s`, "sh", "-c", script],
    // GIT_TERMINAL_PROMPT=0 makes git fail fast instead of hanging on a
    // credential prompt for private/nonexistent repos (belt-and-braces
    // alongside Tty: false below, which already denies it a real terminal).
    Env: [...Object.entries(env).map(([k, v]) => `${k}=${v}`), "GIT_TERMINAL_PROMPT=0"],
    Tty: false,
    WorkingDir: "/workspace",
    HostConfig: {
      Memory: MEMORY_MB * 1024 * 1024,
      NanoCpus: 1_000_000_000,
      PidsLimit: 128,
      NetworkMode: network ? "bridge" : "none",
      AutoRemove: false,
      Binds: mounts.map((m) => `${m.hostPath}:${m.containerPath}${m.readOnly ? ":ro" : ""}`),
    },
  });

  const startedAt = Date.now();
  let timedOut = false;
  const chunks: Buffer[] = [];

  try {
    const attachStream = await container.attach({ stream: true, stdout: true, stderr: true });
    const sink = new Writable({
      write(chunk, _enc, cb) {
        chunks.push(chunk);
        cb();
      },
    });
    docker.modem.demuxStream(attachStream, sink, sink);

    await container.start();

    const waitResult = await Promise.race([
      container.wait(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("SANDBOX_HANG_TIMEOUT")), TIMEOUT_SECONDS * 1000 + HANG_GRACE_MS)
      ),
    ]).catch(async () => {
      timedOut = true;
      await container.kill().catch(() => {});
      return { StatusCode: null as number | null };
    });

    const output = truncate(Buffer.concat(chunks).toString("utf8"), outputLimit);

    return {
      exitCode: waitResult.StatusCode,
      output,
      durationMs: Date.now() - startedAt,
      timedOut,
    };
  } finally {
    await container.remove({ force: true }).catch(() => {});
  }
}

// Runs entirely inside the sandbox container as the unprivileged `sandbox` user.
// SOURCE_URL is passed as an env var (never string-interpolated into the script)
// so a malicious repo URL can't break out into shell syntax.
const TEST_SCRIPT = `
git clone --depth 1 --quiet "$SOURCE_URL" repo
CLONE_STATUS=$?
if [ $CLONE_STATUS -ne 0 ]; then
  echo CLONE_FAILED
  exit $CLONE_STATUS
fi
cd repo
if [ ! -f package.json ]; then
  echo UNSUPPORTED_PROJECT_TYPE
  exit 0
fi
npm ci --no-audit --no-fund || npm install --no-audit --no-fund
INSTALL_STATUS=$?
if [ $INSTALL_STATUS -ne 0 ]; then
  echo INSTALL_FAILED
  exit $INSTALL_STATUS
fi
npm test --if-present
`;

// Single-acquisition clone: runs once per analysis into a bind-mounted host
// directory that static/dynamic/AI stages all subsequently read from, instead
// of each stage cloning independently. Captures the commit SHA into a
// sentinel file (written last, only on full success) so a caller can tell a
// complete acquisition apart from one that crashed mid-clone.
const ACQUIRE_SCRIPT = `
git clone --depth 1 --quiet "$SOURCE_URL" repo
CLONE_STATUS=$?
if [ $CLONE_STATUS -ne 0 ]; then
  echo CLONE_FAILED
  exit $CLONE_STATUS
fi
cd repo
mkdir -p .ecqs-meta
git rev-parse HEAD > .ecqs-meta/commit
touch .ecqs-meta/acquired
`;

// workspaceDirHostPath is the host directory that ends up containing
// `repo/` (and `repo/.ecqs-meta/`) after this runs - the same directory
// every later stage bind-mounts (read-only) to read the acquired repo.
export async function acquireRepositoryInSandbox(sourceUrl: string, workspaceDirHostPath: string): Promise<SandboxRunResult> {
  return runInSandbox({
    env: { SOURCE_URL: sourceUrl },
    script: ACQUIRE_SCRIPT,
    outputLimit: 10_000,
    mounts: [{ hostPath: workspaceDirHostPath, containerPath: "/workspace", readOnly: false }],
  });
}

export async function runDynamicAnalysis(sourceUrl: string): Promise<SandboxRunResult> {
  return runInSandbox({ env: { SOURCE_URL: sourceUrl }, script: TEST_SCRIPT, outputLimit: 10_000 });
}

// Clones the repo and prints a bounded sample of source files (extension
// allowlist, per-file byte cap, file count cap) so the caller can feed real
// code to an LLM without ever letting the untrusted repo touch the host
// filesystem or execute anything beyond `git clone`.
const SAMPLE_SCRIPT = `
git clone --depth 1 --quiet "$SOURCE_URL" repo
CLONE_STATUS=$?
if [ $CLONE_STATUS -ne 0 ]; then
  echo CLONE_FAILED
  exit $CLONE_STATUS
fi
cd repo
FILES=$(find . -type f \\
  \\( -name '*.ts' -o -name '*.tsx' -o -name '*.js' -o -name '*.jsx' -o -name '*.py' \\
     -o -name '*.go' -o -name '*.rb' -o -name '*.java' -o -name '*.md' -o -name 'package.json' \\) \\
  -not -path './node_modules/*' -not -path './.git/*' | sort | head -n 25)
if [ -z "$FILES" ]; then
  echo NO_SAMPLEABLE_FILES
  exit 0
fi
for f in $FILES; do
  echo "----FILE: \${f#./}----"
  head -c 4000 "$f"
  echo
done
`;

export async function collectSourceSample(sourceUrl: string): Promise<SandboxRunResult> {
  return runInSandbox({ env: { SOURCE_URL: sourceUrl }, script: SAMPLE_SCRIPT, outputLimit: 60_000 });
}

// Same clone-and-dump shape as SAMPLE_SCRIPT, but for static analysis rather
// than an LLM prompt: full file contents (no 4000-byte truncation) so the
// tree-sitter extractors don't parse a statement cut off mid-way. Bounded by
// file count and a per-file size cap instead, and restricted to the
// languages the static extractors actually parse (JS/TS/Python/Java/Go/C/
// C++/C#) plus each ecosystem's dependency manifest for the OSV.dev CVE
// check (package.json/npm, requirements.txt/PyPI, pom.xml/Maven, go.mod/Go,
// *.csproj/NuGet - C/C++ have no manifest OSV recognises as an ecosystem).
const STATIC_SAMPLE_SCRIPT = `
git clone --depth 1 --quiet "$SOURCE_URL" repo
CLONE_STATUS=$?
if [ $CLONE_STATUS -ne 0 ]; then
  echo CLONE_FAILED
  exit $CLONE_STATUS
fi
cd repo
FILES=$(find . -type f \\
  \\( -name '*.ts' -o -name '*.tsx' -o -name '*.js' -o -name '*.jsx' \\
     -o -name '*.py' -o -name '*.java' -o -name '*.go' -o -name 'package.json' \\
     -o -name '*.c' -o -name '*.h' -o -name '*.cpp' -o -name '*.cc' -o -name '*.cxx' -o -name '*.hpp' -o -name '*.hxx' -o -name '*.cs' \\
     -o -name 'requirements.txt' -o -name 'pom.xml' -o -name 'go.mod' -o -name '*.csproj' \\) \\
  -not -path './node_modules/*' -not -path './.git/*' -not -name '*.test.*' -not -name '*.spec.*' | sort | head -n 40)
if [ -z "$FILES" ]; then
  echo NO_SAMPLEABLE_FILES
  exit 0
fi
for f in $FILES; do
  echo "----FILE: \${f#./}----"
  head -c 20000 "$f"
  echo
done
`;

export async function collectStaticAnalysisSample(sourceUrl: string): Promise<SandboxRunResult> {
  return runInSandbox({ env: { SOURCE_URL: sourceUrl }, script: STATIC_SAMPLE_SCRIPT, outputLimit: 400_000 });
}

const SNIPPET_RUNTIMES: Record<string, { ext: string; cmd: string }> = {
  javascript: { ext: "js", cmd: "node" },
  python: { ext: "py", cmd: "python3" },
};

export function isSnippetLanguageSupported(language: string): boolean {
  return language.toLowerCase() in SNIPPET_RUNTIMES;
}

export function supportedSnippetLanguages(): string[] {
  return Object.keys(SNIPPET_RUNTIMES);
}

// Executes an arbitrary pasted/uploaded code snippet directly (no repo, no
// install step). Network is disabled: unlike a known repo URL, a pasted
// snippet has no provenance at all, so it gets no network access regardless
// of what it claims to need.
const SNIPPET_SCRIPT = `
echo "$CODE_B64" | base64 -d > "snippet.$FILE_EXT"
"$RUN_CMD" "snippet.$FILE_EXT"
`;

export async function runSnippet(code: string, language: string): Promise<SandboxRunResult> {
  const runtime = SNIPPET_RUNTIMES[language.toLowerCase()];
  if (!runtime) throw new Error(`Dynamic execution is not supported for ${language}`);

  return runInSandbox({
    env: {
      CODE_B64: Buffer.from(code, "utf8").toString("base64"),
      FILE_EXT: runtime.ext,
      RUN_CMD: runtime.cmd,
    },
    script: SNIPPET_SCRIPT,
    outputLimit: 10_000,
    network: false,
  });
}
