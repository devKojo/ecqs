import path from "node:path";
import { Writable } from "node:stream";
import Docker from "dockerode";

const docker = new Docker();

const SANDBOX_IMAGE = "ecqs-dynamic-sandbox:latest";
const SANDBOX_BUILD_CONTEXT = path.resolve(__dirname, "../../../sandbox");
const TIMEOUT_SECONDS = Number(process.env.SANDBOX_TIMEOUT_SECONDS) || 120;
const MEMORY_MB = Number(process.env.SANDBOX_MEMORY_MB) || 512;
const OUTPUT_LIMIT = 10_000;
const HANG_GRACE_MS = 15_000;

export interface SandboxRunResult {
  exitCode: number | null;
  output: string;
  durationMs: number;
  timedOut: boolean;
}

// Runs entirely inside the sandbox container as the unprivileged `sandbox` user.
// SOURCE_URL is passed as an env var (never string-interpolated into the script)
// so a malicious repo URL can't break out into shell syntax.
const RUN_SCRIPT = `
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

function truncate(text: string): string {
  return text.length > OUTPUT_LIMIT ? `${text.slice(0, OUTPUT_LIMIT)}\n...[truncated]` : text;
}

export async function runDynamicAnalysis(sourceUrl: string): Promise<SandboxRunResult> {
  await ensureImage();

  const container = await docker.createContainer({
    Image: SANDBOX_IMAGE,
    Cmd: ["timeout", `${TIMEOUT_SECONDS}s`, "sh", "-c", RUN_SCRIPT],
    // GIT_TERMINAL_PROMPT=0 makes git fail fast instead of hanging on a
    // credential prompt for private/nonexistent repos (belt-and-braces
    // alongside Tty: false below, which already denies it a real terminal).
    Env: [`SOURCE_URL=${sourceUrl}`, "GIT_TERMINAL_PROMPT=0"],
    Tty: false,
    WorkingDir: "/workspace",
    HostConfig: {
      Memory: MEMORY_MB * 1024 * 1024,
      NanoCpus: 1_000_000_000,
      PidsLimit: 128,
      NetworkMode: "bridge",
      AutoRemove: false,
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

    const output = truncate(Buffer.concat(chunks).toString("utf8"));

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
