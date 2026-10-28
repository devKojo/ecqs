export interface SampledFile {
  path: string;
  content: string;
}

const EXTENSION_LANGUAGE: Record<string, string> = {
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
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
  php: "php",
};

export function languageForPath(filePath: string): string | null {
  const ext = filePath.split(".").pop()?.toLowerCase();
  return ext ? (EXTENSION_LANGUAGE[ext] ?? null) : null;
}

const TEST_PATH_PATTERN = /(\.test\.|\.spec\.|\/tests?\/|\/__tests__\/)/;

export function isTestFile(filePath: string): boolean {
  return TEST_PATH_PATTERN.test(filePath);
}
