export interface SampledFile {
  path: string;
  content: string;
}

const FILE_MARKER = /^----FILE: (.+)----$/;

// Splits the `----FILE: path----\n<content>` dump produced by the sandbox's
// SAMPLE_SCRIPT / STATIC_SAMPLE_SCRIPT into per-file records.
export function parseSample(dump: string): SampledFile[] {
  const lines = dump.split("\n");
  const files: SampledFile[] = [];
  let currentPath: string | null = null;
  let currentLines: string[] = [];

  const flush = () => {
    if (currentPath !== null) {
      files.push({ path: currentPath, content: currentLines.join("\n") });
    }
  };

  for (const line of lines) {
    const match = FILE_MARKER.exec(line);
    if (match) {
      flush();
      currentPath = match[1]!;
      currentLines = [];
    } else if (currentPath !== null) {
      currentLines.push(line);
    }
  }
  flush();

  return files;
}

const EXTENSION_LANGUAGE: Record<string, string> = {
  ts: "typescript",
  tsx: "tsx",
  js: "javascript",
  jsx: "jsx",
  py: "python",
  java: "java",
  go: "go",
  c: "c",
  h: "c",
  cpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  hxx: "cpp",
  cs: "csharp",
};

export function languageForPath(filePath: string): string | null {
  const ext = filePath.split(".").pop()?.toLowerCase();
  return ext ? (EXTENSION_LANGUAGE[ext] ?? null) : null;
}

const TEST_PATH_PATTERN = /(\.test\.|\.spec\.|\/tests?\/|\/__tests__\/)/;

export function isTestFile(filePath: string): boolean {
  return TEST_PATH_PATTERN.test(filePath);
}
