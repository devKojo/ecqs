import { randomBytes } from "node:crypto";
import path from "node:path";
import { Writable } from "node:stream";
import Docker from "dockerode";

const docker = new Docker();

// Bump the tag whenever sandbox/Dockerfile changes: an image already built under the old tag is never rebuilt.
// Old tags are never removed automatically (deleting images behind the developer's back is worse than a few GB of disk).
// After a bump, list them with `docker images ecqs-dynamic-sandbox` and remove unused ones with
// `docker rmi ecqs-dynamic-sandbox:<old-tag>`.
const SANDBOX_IMAGE = "ecqs-dynamic-sandbox:3";
const SANDBOX_BUILD_CONTEXT = path.resolve(__dirname, "../../../sandbox");
const TIMEOUT_SECONDS = Number(process.env.SANDBOX_TIMEOUT_SECONDS) || 120;
const MEMORY_MB = Number(process.env.SANDBOX_MEMORY_MB) || 512;
const HANG_GRACE_MS = 15_000;
// A container that prints more than this is killed; only the first outputLimit characters are ever kept.
const FLOOD_BYTES = 5_000_000;
// After the timeout's SIGTERM, SIGKILL follows this many seconds later if the process is still alive.
const KILL_AFTER_SECONDS = 5;
// A pasted snippet should finish quickly; repo-level stages (clone, install, test) get the full limit.
const SNIPPET_TIMEOUT_SECONDS = Number(process.env.SANDBOX_SNIPPET_TIMEOUT_SECONDS) || 30;
const SANDBOX_CPUS = 1;
const SANDBOX_PIDS = 128;
// The limits a pasted snippet runs under. runSnippet and runInSandbox read these, and the Trace records them, so the
// limits on record are the limits that were enforced.
export const SNIPPET_SANDBOX_LIMITS = {
  image: SANDBOX_IMAGE,
  network: false,
  memoryMb: MEMORY_MB,
  vcpus: SANDBOX_CPUS,
  pids: SANDBOX_PIDS,
  timeoutSeconds: SNIPPET_TIMEOUT_SECONDS,
  hangGraceSeconds: HANG_GRACE_MS / 1000,
  outputLimit: 10_000,
} as const;
// The only writable places in an isolated (read-only root) snippet container; all in-memory and size-capped.
// `exec` is required: Docker mounts a tmpfs noexec unless told otherwise, and compiled snippets (gcc, g++, go run)
// execute the binary they just built from the working directory or /tmp.
// The two .NET paths matter for C#: with a read-only root, `dotnet` creates its named-mutex files under the sandbox
// user's passwd home (not $HOME) and its SDK metadata under the install dir, and crashes with an IOException on
// 'NuGet-Migrations' if it cannot write them. No `exec` there: nothing runs from those directories.
export const ISOLATED_TMPFS: Record<string, string> = {
  "/workspace": "rw,exec,nosuid,size=64m,uid=10001",
  "/tmp": "rw,exec,nosuid,size=128m,uid=10001",
  "/home/sandbox/.dotnet": "rw,nosuid,size=16m,uid=10001",
  "/usr/share/dotnet/metadata": "rw,nosuid,size=16m,uid=10001",
};
// .NET environment for snippets. Without the last four, every C# run prints ~20 lines of "Welcome to .NET" / telemetry notice
// ahead of the program's own output (the user's output ends up at the bottom of the panel), and spends CPU on first-run
// work: generating an ASP.NET HTTPS dev certificate and starting build servers that nothing reuses in a one-shot container.
export const ISOLATED_DOTNET_ENV: readonly string[] = [
  "DOTNET_CLI_HOME=/tmp",
  "DOTNET_NOLOGO=1",
  "DOTNET_CLI_TELEMETRY_OPTOUT=1",
  "DOTNET_SKIP_FIRST_TIME_EXPERIENCE=1",
  "DOTNET_GENERATE_ASPNET_CERTIFICATE=false",
];
// `timeout` exits 124 when it had to stop the command, 137 when it was SIGKILLed.

// Docker itself can't be reached (daemon stopped, socket missing, image can't be built).
export class SandboxUnavailableError extends Error {
  constructor() {
    super("The code sandbox is unavailable right now. Please try again in a few minutes.");
  }
}

function isDockerUnreachable(err: unknown): boolean {
  const e = err as { code?: string; errno?: string; message?: string };
  return (
    ["ECONNREFUSED", "ENOENT", "EPIPE", "ECONNRESET", "ETIMEDOUT", "EACCES"].includes(e?.code ?? e?.errno ?? "") ||
    /connect|docker daemon|socket hang up|no such image/i.test(e?.message ?? "")
  );
}

export interface SandboxRunResult {
  exitCode: number | null;
  output: string;
  durationMs: number;
  timedOut: boolean;
  /** Resource probe of a snippet run, read from the container's cgroup after the program ended. Absent when it could not be read (killed, timed out, cgroup v1). */
  probe?: { peakMemoryMb: number | null; cpuTimeMs: number | null; /** Time the program itself took inside the container (compile step included), without container start-up. */ wallTimeMs: number | null };
}

// The snippet script prints one marker line after the program ends, carrying the cgroup's memory high-water mark, CPU time and
// the in-container wall time. The marker carries a per-run random tag so ordinary output is not mistaken for it, and every
// occurrence is stripped from the output. The last one is the real one (the script prints it after the program has ended), so
// a program that prints a forged line cannot override it. The value is the snippet's own telemetry, never a security boundary.
const PROBE_ENV = "ECQS_PROBE_TAG";
const PROBE_TAIL_BYTES = 600;
export function extractProbe(raw: string, tag: string): { output: string; probe?: SandboxRunResult["probe"] } {
  const re = new RegExp(`\n${tag} mem=(\\d*) cpu=(\\d*) wall=(\\d*)\n?`, "g");
  const all = [...raw.matchAll(re)];
  const m = all[all.length - 1];
  if (!m) return { output: raw };
  const num = (s: string | undefined) => (s ? Number(s) : NaN);
  const mem = num(m[1]);
  const cpu = num(m[2]);
  const wall = num(m[3]);
  return {
    output: raw.replace(re, ""),
    probe: {
      peakMemoryMb: Number.isFinite(mem) ? Math.round((mem / (1024 * 1024)) * 10) / 10 : null,
      cpuTimeMs: Number.isFinite(cpu) ? Math.round(cpu / 1000) : null,
      wallTimeMs: Number.isFinite(wall) ? wall : null,
    },
  };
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

// Builds the sandbox image ahead of the first request. Without this the first dynamic analysis after a fresh
// install holds its HTTP request open for the whole image build (minutes). Best effort: failure is logged and
// the lazy build in runInSandbox still applies.
export function warmSandboxImage(): void {
  ensureImage().catch((err) => console.warn("Sandbox image warm-up failed; it will be retried on first use", err?.message ?? err));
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
  /** Defaults to SANDBOX_TIMEOUT_SECONDS. */
  timeoutSeconds?: number;
  /**
   * Run untrusted pasted code: the container's root filesystem is read-only and the only writable places are
   * in-memory tmpfs mounts (the working directory and /tmp), so code can neither modify the image nor leave
   * anything behind, and cannot reach host files because nothing is bind-mounted.
   */
  isolated?: boolean;
}

async function runInSandbox({ env, script, outputLimit, network = true, mounts = [], timeoutSeconds = TIMEOUT_SECONDS, isolated = false }: RunOptions): Promise<SandboxRunResult> {
  let container: Docker.Container;
  try {
    await ensureImage();
    container = await docker.createContainer({
    Image: SANDBOX_IMAGE,
    Cmd: ["timeout", "-k", `${KILL_AFTER_SECONDS}s`, `${timeoutSeconds}s`, "sh", "-c", script],
    // GIT_TERMINAL_PROMPT=0 makes git fail fast instead of hanging on a
    // credential prompt for private/nonexistent repos (belt-and-braces
    // alongside Tty: false below, which already denies it a real terminal).
    // CI=1 stops watch-mode test runners (react-scripts, jest, vitest) from waiting for input until the timeout.
    Env: [...Object.entries(env).map(([k, v]) => `${k}=${v}`), "GIT_TERMINAL_PROMPT=0", "CI=1",...(isolated ? ["HOME=/tmp", ...ISOLATED_DOTNET_ENV, "GOCACHE=/tmp/go-cache", "GOPATH=/tmp/go"] : [])],
    Tty: false,
    WorkingDir: "/workspace",
    HostConfig: {
      Memory: MEMORY_MB * 1024 * 1024,
      NanoCpus: SANDBOX_CPUS * 1_000_000_000,
      PidsLimit: SANDBOX_PIDS,
      NetworkMode: network ? "bridge" : "none",
      // No Linux capabilities and no privilege escalation (setuid binaries) for anything running in the sandbox.
      CapDrop: ["ALL"],
      SecurityOpt: ["no-new-privileges"],
      ...(isolated
        ? {
            ReadonlyRootfs: true,
            // `exec` is required: Docker mounts a tmpfs noexec unless told otherwise, and compiled snippets
            // (gcc, g++, go run) execute the binary they just built from the working directory or /tmp. The mounts
            // are size-capped, nosuid, and on a read-only root as a non-root user with no capabilities, so the user's
            // own binary can run inside the box and nowhere else.
            Tmpfs: ISOLATED_TMPFS,
          }
        : {}),
      AutoRemove: false,
      Binds: mounts.map((m) => `${m.hostPath}:${m.containerPath}${m.readOnly ? ":ro" : ""}`),
    },
    });
  } catch (err) {
    if (isDockerUnreachable(err)) throw new SandboxUnavailableError();
    throw err;
  }

  const startedAt = Date.now();
  let timedOut = false;
  let flooded = false;
  const chunks: Buffer[] = [];

  try {
    const attachStream = await container.attach({ stream: true, stdout: true, stderr: true });
    // Only the first bytes are kept: a snippet that prints without end must not fill the API process's memory.
    // Once the container has produced FLOOD_BYTES it is killed rather than left to keep printing.
    const captureLimit = outputLimit * 4;
    let captured = 0;
    let produced = 0;
    // The end of the stream is kept as well, so the probe line is found even after a program printed more than captureLimit.
    let tail: Buffer = Buffer.alloc(0);
    const sink = new Writable({
      write(chunk: Buffer, _enc, cb) {
        produced += chunk.length;
        tail = Buffer.concat([tail, chunk]).subarray(-PROBE_TAIL_BYTES);
        if (captured < captureLimit) {
          const part = chunk.subarray(0, captureLimit - captured);
          chunks.push(part);
          captured += part.length;
        }
        if (produced > FLOOD_BYTES && !flooded) {
          flooded = true;
          void container.kill().catch(() => {});
        }
        cb();
      },
    });
    docker.modem.demuxStream(attachStream, sink, sink);

    await container.start();

    const waitResult = await Promise.race([
      container.wait(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("SANDBOX_HANG_TIMEOUT")), timeoutSeconds * 1000 + HANG_GRACE_MS)
      ),
    ]).catch(async () => {
      timedOut = true;
      await container.kill().catch(() => {});
      return { StatusCode: null as number | null };
    });

    // 124 is `timeout` stopping the command at the limit. 137 (SIGKILL) is a timeout only when the limit has really
    // elapsed (`timeout -k` escalates to KILL); sooner than that the kernel killed it, nearly always for memory.
    const elapsedMs = Date.now() - startedAt;
    if (waitResult.StatusCode === 124 || (waitResult.StatusCode === 137 && elapsedMs >= timeoutSeconds * 1000 - 1000)) timedOut = true;
    const killed = !timedOut && !flooded && waitResult.StatusCode === 137;
    // 134 is SIGABRT: node and others abort rather than being killed when they run out of memory or hit an internal limit.
    const aborted = !timedOut && !flooded && waitResult.StatusCode === 134;
    const rawOutput = Buffer.concat(chunks).toString("utf8") + (produced > captured ? tail.toString("utf8") : "");
    const probeTag = env[PROBE_ENV];
    const extracted: { output: string; probe?: SandboxRunResult["probe"] } = probeTag ? extractProbe(rawOutput, probeTag) : { output: rawOutput };
    let output = truncate(extracted.output, outputLimit);
    const sep = output && !output.endsWith("\n") ? "\n" : "";
    if (flooded) output += `${sep}[Execution stopped: output exceeded ${FLOOD_BYTES / 1_000_000} MB]\n`;
    else if (timedOut) output += `${sep}[Execution timed out after ${timeoutSeconds}s and was stopped]\n`;
    else if (killed) output += `${sep}[Process was killed (exit 137), most likely because it exceeded the ${MEMORY_MB} MB memory limit]\n`;
    else if (aborted) output += `${sep}[Process aborted (exit 134), usually because it ran out of memory or hit an internal limit, for example a very fast output loop]\n`;

    return {
      exitCode: waitResult.StatusCode,
      output,
      durationMs: Date.now() - startedAt,
      timedOut,
      ...(extracted.probe ? { probe: extracted.probe } : {}),
    };
  } catch (err) {
    // The daemon went away between creating and starting the container.
    if (isDockerUnreachable(err)) throw new SandboxUnavailableError();
    throw err;
  } finally {
    await container.remove({ force: true }).catch(() => {});
  }
}

// Single-acquisition clone: runs once per analysis into a bind-mounted host
// directory that static/dynamic/AI stages all subsequently read from, instead
// of each stage cloning independently. Captures the commit SHA into a
// sentinel file (written last, only on full success) so a caller can tell a
// complete acquisition apart from one that crashed mid-clone.
export const ACQUIRE_SCRIPT = `
git clone --depth 1 --quiet "$SOURCE_URL" repo
CLONE_STATUS=$?
if [ $CLONE_STATUS -ne 0 ]; then
  echo CLONE_FAILED
  exit $CLONE_STATUS
fi
cd repo
mkdir -p .ecqs-meta
# safe.directory: the bind mount can be owned by a different uid than the sandbox user (Docker Desktop on
# Windows, or any host user that isn't 10001), which makes git refuse with "dubious ownership".
COMMIT=$(git -c safe.directory='*' rev-parse HEAD)
COMMIT_STATUS=$?
if [ $COMMIT_STATUS -ne 0 ] || [ -z "$COMMIT" ]; then
  echo COMMIT_FAILED
  exit 1
fi
echo "$COMMIT" > .ecqs-meta/commit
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

// Runs the language-aware dynamic test detector (dynamic-test-detector.ts)
// against the single-acquisition workspace a prior stage already cloned,
// instead of cloning again. The acquired repo is bind-mounted READ-ONLY at
// /workspace-ro - the script itself copies it into the container's own
// writable layer before any install/test step, so the shared workspace
// stays immutable.
export async function runDynamicTestFromWorkspace(repoDirHostPath: string, script: string): Promise<SandboxRunResult> {
  return runInSandbox({
    env: {},
    script,
    outputLimit: 20_000,
    mounts: [{ hostPath: repoDirHostPath, containerPath: "/workspace-ro", readOnly: true }],
  });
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

// `run` receives the written source file's path (relative, e.g.
// "snippet.java") and must produce a single shell command that compiles (if
// needed) and executes it, writing to stdout/stderr and exiting non-zero on
// either a compile or a runtime failure. Interpreted languages just run the
// file directly; compiled ones chain a compile step with `&&` so a compile
// error is reported instead of silently trying to run a stale/missing binary.
const SNIPPET_RUNTIMES: Record<string, { ext: string; run: (file: string) => string }> = {
  javascript: { ext: "js", run: (f) => `node "${f}"` },
  // `tsx` is installed globally in the sandbox image (see Dockerfile) rather
  // than resolved via `npx` on demand - the container has no network access,
  // so anything not already present in the image can never be fetched.
  typescript: { ext: "ts", run: (f) => `tsx "${f}"` },
  python: { ext: "py", run: (f) => `python3 "${f}"` },
  // Java 11+'s single-file source-launch mode (JEP 330): `java Foo.java` compiles
  // and runs in one step and - unlike `javac` - does not require the file name to
  // match the public class name, which matters here since the file is always
  // named "snippet.java" regardless of what class the pasted code declares.
  java: { ext: "java", run: (f) => `java "${f}"` },
  // The sandbox image ships a pre-compiled standard library in /opt/go-cache; copy it into this run's (tmpfs) GOCACHE so
  // `go run` doesn't spend most of the time limit recompiling fmt, os, strings, ...
  go: { ext: "go", run: (f) => `mkdir -p "$GOCACHE" && cp -a /opt/go-cache/. "$GOCACHE"/ 2>/dev/null; go run "${f}"` },
  c: { ext: "c", run: (f) => `gcc "${f}" -o snippet_bin && ./snippet_bin` },
  cpp: { ext: "cpp", run: (f) => `g++ "${f}" -o snippet_bin && ./snippet_bin` },
  // No single-file `dotnet run` for a loose .cs file, so a throwaway console
  // project is scaffolded around the pasted source (see csproj const below)
  // rather than shelling out to `dotnet new`, which would need to hit
  // NuGet/template caches on every run.
  php: { ext: "php", run: (f) => `php "${f}"` },
  csharp: { ext: "cs", run: (f) => `mkdir -p csproj && mv "${f}" csproj/Program.cs && printf '%s' "$CSPROJ" > csproj/snippet.csproj && cd csproj && dotnet run --configuration Release` },
};

export function isSnippetLanguageSupported(language: string): boolean {
  return language.toLowerCase() in SNIPPET_RUNTIMES;
}

export function supportedSnippetLanguages(): string[] {
  return Object.keys(SNIPPET_RUNTIMES);
}

// Minimal throwaway console-app project file for the C# snippet path above -
// deliberately fixed/inline rather than generated via `dotnet new` so the
// only per-run cost is `dotnet run`'s own restore+build, not a template fetch.
const CSHARP_CSPROJ = `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>net8.0</TargetFramework>
    <Nullable>disable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
  </PropertyGroup>
</Project>
`;

// Executes an arbitrary pasted/uploaded code snippet directly (no repo, no
// install step). Network is disabled: unlike a known repo URL, a pasted
// snippet has no provenance at all, so it gets no network access regardless
// of what it claims to need - this also means the C# path's `dotnet run`
// restore must resolve entirely from the SDK's bundled/offline NuGet cache.
// RUN_CMD (unlike the old single-binary-name version this replaced) is a
// full shell command line - quoting, "&&" compile-then-run chains, etc. -
// so it must go through eval to be re-parsed as shell syntax rather than
// just field-split into literal words by a bare unquoted expansion.
// The source travels in environment variables, and Linux rejects any single one over 128 KB ("argument list too long"),
// so it is split across CODE_B64_0..n of at most CODE_CHUNK_CHARS each and re-joined in the script.
export const CODE_CHUNK_CHARS = 100_000;
export function splitCodeForEnv(code: string): Record<string, string> {
  const b64 = Buffer.from(code, "utf8").toString("base64");
  const env: Record<string, string> = {};
  for (let i = 0, n = 0; i < Math.max(b64.length, 1); i += CODE_CHUNK_CHARS, n++) env[`CODE_B64_${n}`] = b64.slice(i, i + CODE_CHUNK_CHARS);
  return env;
}
export function snippetScript(chunkNames: string[]): string {
  return `
printf '%s' ${chunkNames.map((n) => `"$${n}"`).join(" ")} | base64 -d > "snippet.$FILE_EXT"
ECQS_T0=$(date +%s%N 2>/dev/null)
eval "$RUN_CMD"
ECQS_RC=$?
ECQS_T1=$(date +%s%N 2>/dev/null)
ECQS_WALL=""
if [ -n "$ECQS_T0" ] && [ -n "$ECQS_T1" ]; then ECQS_WALL=$(( (ECQS_T1 - ECQS_T0) / 1000000 )); fi
printf '\\n%s mem=%s cpu=%s wall=%s\\n' "$${PROBE_ENV}" "$(cat /sys/fs/cgroup/memory.peak 2>/dev/null)" "$(sed -n 's/^usage_usec //p' /sys/fs/cgroup/cpu.stat 2>/dev/null)" "$ECQS_WALL"
exit $ECQS_RC
`;
}

export async function runSnippet(code: string, language: string): Promise<SandboxRunResult> {
  const runtime = SNIPPET_RUNTIMES[language.toLowerCase()];
  if (!runtime) throw new Error(`Dynamic execution is not supported for ${language}`);

  const codeEnv = splitCodeForEnv(code);
  return runInSandbox({
    env: {
      ...codeEnv,
      FILE_EXT: runtime.ext,
      RUN_CMD: runtime.run(`snippet.${runtime.ext}`),
      CSPROJ: CSHARP_CSPROJ,
      [PROBE_ENV]: `ECQS_PROBE_${randomBytes(12).toString("hex")}`,
    },
    script: snippetScript(Object.keys(codeEnv)),
    outputLimit: SNIPPET_SANDBOX_LIMITS.outputLimit,
    network: SNIPPET_SANDBOX_LIMITS.network,
    isolated: true,
    timeoutSeconds: SNIPPET_SANDBOX_LIMITS.timeoutSeconds,
  });
}
