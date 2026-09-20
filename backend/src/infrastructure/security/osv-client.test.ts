import { afterEach, describe, expect, it, vi } from "vitest";
import { checkDependencies, detectManifest } from "./osv-client";

describe("detectManifest", () => {
  it("detects an npm manifest via package.json filename", () => {
    const content = JSON.stringify({ dependencies: { lodash: "^4.17.15" }, devDependencies: { vitest: "1.0.0" } });
    const result = detectManifest(content, "package.json");
    expect(result).toEqual({
      ecosystem: "npm",
      entries: [
        { name: "lodash", version: "4.17.15" },
        { name: "vitest", version: "1.0.0" },
      ],
    });
  });

  it("detects an npm manifest by content shape under any filename", () => {
    const content = JSON.stringify({ dependencies: { express: "4.17.1" } });
    expect(detectManifest(content, "source_a.txt")).toEqual({ ecosystem: "npm", entries: [{ name: "express", version: "4.17.1" }] });
    expect(detectManifest(content)).toEqual({ ecosystem: "npm", entries: [{ name: "express", version: "4.17.1" }] });
  });

  it("returns null for a package.json-named file with no dependency keys", () => {
    expect(detectManifest(JSON.stringify({ name: "not-a-manifest" }), "package.json")).toBeNull();
  });

  it("detects a PyPI manifest from requirements.txt content", () => {
    const content = "flask==2.0.1\n# a comment\n\ndjango==3.2.0\nrequests==2.25.1\n";
    expect(detectManifest(content, "requirements.txt")).toEqual({
      ecosystem: "PyPI",
      entries: [
        { name: "flask", version: "2.0.1" },
        { name: "django", version: "3.2.0" },
        { name: "requests", version: "2.25.1" },
      ],
    });
  });

  it("does not treat arbitrary text as a PyPI manifest", () => {
    expect(detectManifest("just some plain prose\nwith no equals signs at all\n")).toBeNull();
  });

  it("detects a Go manifest from a go.mod require block", () => {
    const content = `module example.com/app

go 1.21

require (
\tgolang.org/x/text v0.3.0
\tgithub.com/pkg/errors v0.9.1
)
`;
    expect(detectManifest(content, "go.mod")).toEqual({
      ecosystem: "Go",
      entries: [
        { name: "golang.org/x/text", version: "v0.3.0" },
        { name: "github.com/pkg/errors", version: "v0.9.1" },
      ],
    });
  });

  it("detects a Go manifest from a single-line require statement", () => {
    const content = "module example.com/app\n\ngo 1.21\n\nrequire golang.org/x/text v0.3.0\n";
    expect(detectManifest(content, "go.mod")).toEqual({ ecosystem: "Go", entries: [{ name: "golang.org/x/text", version: "v0.3.0" }] });
  });

  it("detects a Maven manifest from pom.xml dependency blocks", () => {
    const content = `<project>
      <dependencies>
        <dependency>
          <groupId>org.apache.commons</groupId>
          <artifactId>commons-lang3</artifactId>
          <version>3.9</version>
        </dependency>
      </dependencies>
    </project>`;
    expect(detectManifest(content, "pom.xml")).toEqual({ ecosystem: "Maven", entries: [{ name: "org.apache.commons:commons-lang3", version: "3.9" }] });
  });

  it("skips a Maven dependency whose version is a property placeholder", () => {
    const content = `<project><dependencies><dependency><groupId>g</groupId><artifactId>a</artifactId><version>\${some.prop}</version></dependency></dependencies></project>`;
    expect(detectManifest(content, "pom.xml")).toBeNull();
  });

  it("detects a NuGet manifest from a .csproj's self-closing PackageReference elements", () => {
    const content = `<Project Sdk="Microsoft.NET.Sdk">
      <ItemGroup>
        <PackageReference Include="Newtonsoft.Json" Version="12.0.1" />
      </ItemGroup>
    </Project>`;
    expect(detectManifest(content, "MyApp.csproj")).toEqual({ ecosystem: "NuGet", entries: [{ name: "Newtonsoft.Json", version: "12.0.1" }] });
  });

  it("detects a NuGet manifest from a .csproj's child-element Version form", () => {
    const content = `<Project><ItemGroup><PackageReference Include="Newtonsoft.Json"><Version>12.0.1</Version></PackageReference></ItemGroup></Project>`;
    expect(detectManifest(content, "MyApp.csproj")).toEqual({ ecosystem: "NuGet", entries: [{ name: "Newtonsoft.Json", version: "12.0.1" }] });
  });

  it("detects a NuGet manifest by content shape under any filename ending in .csproj", () => {
    const content = `<Project><ItemGroup><PackageReference Include="Serilog" Version="2.10.0" /></ItemGroup></Project>`;
    expect(detectManifest(content, "source_a.csproj")).toEqual({ ecosystem: "NuGet", entries: [{ name: "Serilog", version: "2.10.0" }] });
  });

  it("returns null for content that matches no known manifest format", () => {
    expect(detectManifest("function add(a, b) { return a + b; }")).toBeNull();
  });
});

describe("checkDependencies", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("tags each result with the manifest's ecosystem", async () => {
    const fetchMock = vi.fn(async (url: string, _init?: { body?: string }) => {
      if (url.includes("querybatch")) {
        return { ok: true, json: async () => ({ results: [{ vulns: [{ id: "GHSA-abc" }] }] }) };
      }
      return { ok: true, json: async () => ({ id: "GHSA-abc", summary: "A ReDoS bug", database_specific: { severity: "MODERATE" } }) };
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await checkDependencies({ ecosystem: "PyPI", entries: [{ name: "django", version: "3.2.0" }] });

    expect(result).toEqual([
      { package: "django", version: "3.2.0", ecosystem: "PyPI", vulnerabilities: [{ id: "GHSA-abc", summary: "A ReDoS bug", severity: "MODERATE" }] },
    ]);
    const batchCall = fetchMock.mock.calls.find(([url]) => url.includes("querybatch"));
    const body = JSON.parse(batchCall![1]!.body!);
    expect(body.queries[0].package.ecosystem).toBe("PyPI");
  });

  it("collapses alias IDs for the same underlying bug into one finding, preferring the GHSA copy's severity", async () => {
    const vulnDetails: Record<string, unknown> = {
      "GHSA-m2qf-hxjv-5gpq": {
        id: "GHSA-m2qf-hxjv-5gpq",
        summary: "Flask vulnerable to session cookie disclosure",
        aliases: ["CVE-2023-30861", "PYSEC-2023-62"],
        database_specific: { severity: "HIGH" },
      },
      "PYSEC-2023-62": {
        id: "PYSEC-2023-62",
        summary: "",
        aliases: ["CVE-2023-30861", "GHSA-m2qf-hxjv-5gpq"],
        // no severity field at all - mirrors the real OSV record
      },
    };
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("querybatch")) {
        return { ok: true, json: async () => ({ results: [{ vulns: [{ id: "GHSA-m2qf-hxjv-5gpq" }, { id: "PYSEC-2023-62" }] }] }) };
      }
      const id = url.split("/").pop()!;
      return { ok: true, json: async () => vulnDetails[id] };
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await checkDependencies({ ecosystem: "PyPI", entries: [{ name: "flask", version: "2.0.1" }] });

    expect(result).toEqual([
      {
        package: "flask",
        version: "2.0.1",
        ecosystem: "PyPI",
        vulnerabilities: [
          { id: "GHSA-m2qf-hxjv-5gpq", summary: "Flask vulnerable to session cookie disclosure", severity: "HIGH" },
        ],
      },
    ]);
  });

  it("does not merge unrelated vulns that happen to share no alias", async () => {
    const vulnDetails: Record<string, unknown> = {
      "GHSA-aaaa": { id: "GHSA-aaaa", summary: "Bug one", database_specific: { severity: "HIGH" } },
      "GHSA-bbbb": { id: "GHSA-bbbb", summary: "Bug two", database_specific: { severity: "LOW" } },
    };
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("querybatch")) {
        return { ok: true, json: async () => ({ results: [{ vulns: [{ id: "GHSA-aaaa" }, { id: "GHSA-bbbb" }] }] }) };
      }
      const id = url.split("/").pop()!;
      return { ok: true, json: async () => vulnDetails[id] };
    });
    vi.stubGlobal("fetch", fetchMock);

    const result = await checkDependencies({ ecosystem: "npm", entries: [{ name: "lodash", version: "4.17.15" }] });

    expect(result[0]!.vulnerabilities).toHaveLength(2);
    expect(result[0]!.vulnerabilities.map((v) => v.id).sort()).toEqual(["GHSA-aaaa", "GHSA-bbbb"]);
  });
});
