import { describe, it, expect } from "vitest";
import Docker from "dockerode";
import { ISOLATED_DOTNET_ENV, ISOLATED_TMPFS, runSnippet } from "./docker-sandbox";

// Regression: C# snippets always failed with
//   System.IO.IOException ... 'NuGet-Migrations'
// because, on the read-only root, `dotnet` could not create its named-mutex files under the sandbox user's home
// or its SDK metadata under the install directory.
describe("isolated sandbox writable mounts", () => {
  it("keeps /workspace and /tmp executable (compiled snippets run what they build there)", () => {
    expect(ISOLATED_TMPFS["/workspace"]).toContain("exec");
    expect(ISOLATED_TMPFS["/tmp"]).toContain("exec");
  });

  it("gives dotnet writable, size-capped, in-memory homes for its mutex files and SDK metadata", () => {
    for (const path of ["/home/sandbox/.dotnet", "/usr/share/dotnet/metadata"]) {
      const opts = ISOLATED_TMPFS[path];
      expect(opts, path).toBeDefined();
      expect(opts).toContain("rw");
      expect(opts).toContain("nosuid");
      expect(opts).toMatch(/size=\d+m/);
      expect(opts).toContain("uid=10001");
    }
  });
});

describe("isolated .NET environment", () => {
  it("silences the first-run banner and telemetry notice and skips first-run setup", () => {
    expect(ISOLATED_DOTNET_ENV).toEqual(
      expect.arrayContaining(["DOTNET_NOLOGO=1", "DOTNET_CLI_TELEMETRY_OPTOUT=1", "DOTNET_SKIP_FIRST_TIME_EXPERIENCE=1", "DOTNET_GENERATE_ASPNET_CERTIFICATE=false"])
    );
  });
});

// Needs a running Docker daemon and the already-built sandbox image; skipped otherwise so CI without Docker stays green.
async function sandboxImageAvailable(): Promise<boolean> {
  try {
    const images = await new Docker().listImages({ filters: JSON.stringify({ reference: ["ecqs-dynamic-sandbox:3"] }) });
    return images.length > 0;
  } catch {
    return false;
  }
}

describe("C# snippet in the real sandbox", () => {
  it("compiles and runs a C# program instead of crashing on NuGet-Migrations", async (ctx) => {
    if (!(await sandboxImageAvailable())) ctx.skip();
    const result = await runSnippet('System.Console.WriteLine("hello from csharp");', "csharp");
    expect(result.output).not.toContain("NuGet-Migrations");
    expect(result.output).toContain("hello from csharp");
    // The user's output must not be buried under the .NET welcome / telemetry notice.
    expect(result.output).not.toMatch(/Welcome to \.NET|Telemetry|Write your first app/);
    expect(result.output.trim()).toBe("hello from csharp");
    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
  }, 120_000);
});
