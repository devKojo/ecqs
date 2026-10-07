import { unzipSync } from "fflate";

// Workspace sources are capped at the same size the analysis endpoints accept
// (MAX_CODE_LENGTH in workspace.types.ts), so a file that gets into the editor
// can always be analysed.
export const MAX_SOURCE_BYTES = 200_000;
export const MAX_ZIP_BYTES = 10 * 1024 * 1024;

// "200 KB" / "10 MB" for user-facing limit messages.
export function formatLimit(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${Math.round(bytes / (1024 * 1024))} MB` : `${Math.round(bytes / 1000)} KB`;
}
// A ZIP can list far more entries than anyone will pick from; beyond this the
// listing is cut off (and flagged) rather than walking an arbitrarily large archive.
export const MAX_ZIP_ENTRIES = 1000;

// Extensions treated as source/text. Anything else is listed as skipped without
// being inflated, which both keeps binaries out of the editors and bounds the
// work done to list a ZIP (nothing is decompressed while listing).
const TEXT_EXTENSIONS = new Set([
  "js", "jsx", "mjs", "cjs", "ts", "tsx", "mts", "cts", "py", "html", "htm", "xml", "css", "scss", "less",
  "java", "kt", "kts", "rb", "go", "rs", "sh", "bash", "zsh", "json", "yaml", "yml", "toml", "md", "txt",
  "c", "h", "cpp", "cc", "cxx", "hpp", "hxx", "cs", "csproj", "php", "swift", "sql", "gradle", "properties",
  "ini", "cfg", "conf", "env", "vue", "svelte",
]);
const TEXT_FILENAMES = new Set(["dockerfile", "makefile", "gemfile", "rakefile", "package.json", "requirements.txt", "pom.xml", "go.mod"]);
const IGNORED_SEGMENTS = new Set(["__MACOSX", ".git", "node_modules", ".DS_Store"]);

export interface ZipListing {
  files: { path: string; size: number }[];
  skipped: { path: string; reason: string }[];
  truncated: boolean;
}

export class InvalidZipError extends Error {
  constructor() {
    super("The file isn't a valid ZIP archive");
  }
}

export class ZipEntryNotFoundError extends Error {
  constructor(path: string) {
    super(`${path} was not found in the ZIP archive (or is too large to open)`);
  }
}

export class NotTextError extends Error {
  constructor(path: string) {
    super(`${path} doesn't look like a UTF-8 text or source file`);
  }
}

// Archive paths are display-only (nothing is ever written to disk), but are
// still normalised so "../" and absolute prefixes can't be used to mislead.
export function normalizeZipPath(name: string): string {
  return name
    .replace(/\\/g, "/")
    .split("/")
    .filter((segment) => segment !== "" && segment !== "." && segment !== "..")
    .join("/");
}

function isTextPath(path: string): boolean {
  const base = path.split("/").pop()!.toLowerCase();
  if (TEXT_FILENAMES.has(base)) return true;
  const dot = base.lastIndexOf(".");
  return dot > 0 && TEXT_EXTENSIONS.has(base.slice(dot + 1));
}

// Lists a ZIP's usable files WITHOUT decompressing any of them: fflate's filter
// is called with each entry's metadata first, and returning false skips the
// inflate entirely, so a zip bomb costs nothing to list.
export function listZip(bytes: Uint8Array): ZipListing {
  const files: ZipListing["files"] = [];
  const skipped: ZipListing["skipped"] = [];
  let seen = 0;
  let truncated = false;

  try {
    unzipSync(bytes, {
      filter: (entry) => {
        if (entry.name.endsWith("/")) return false; // directory
        const path = normalizeZipPath(entry.name);
        if (!path || path.split("/").some((segment) => IGNORED_SEGMENTS.has(segment))) return false;
        if (++seen > MAX_ZIP_ENTRIES) {
          truncated = true;
          return false;
        }
        if (!isTextPath(path)) skipped.push({ path, reason: "Unsupported file type" });
        else if (entry.originalSize > MAX_SOURCE_BYTES) skipped.push({ path, reason: `Larger than ${MAX_SOURCE_BYTES / 1000} KB` });
        else files.push({ path, size: entry.originalSize });
        return false;
      },
    });
  } catch {
    throw new InvalidZipError();
  }

  files.sort((a, b) => a.path.localeCompare(b.path));
  return { files, skipped, truncated };
}

// UTF-8 text only: a NUL byte or invalid UTF-8 means a binary (or differently
// encoded) file that would only show as garbage in the editor.
export function decodeSourceText(bytes: Uint8Array, path: string): string {
  if (bytes.length > MAX_SOURCE_BYTES) throw new NotTextError(path);
  if (bytes.subarray(0, 8000).includes(0)) throw new NotTextError(path);
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  } catch {
    throw new NotTextError(path);
  }
}

// Inflates only the requested entries and returns their text.
export function readZipFiles(bytes: Uint8Array, wantedPaths: string[]): { path: string; content: string }[] {
  const wanted = new Set(wantedPaths.map(normalizeZipPath));
  let unzipped: Record<string, Uint8Array>;
  try {
    unzipped = unzipSync(bytes, {
      filter: (entry) => !entry.name.endsWith("/") && wanted.has(normalizeZipPath(entry.name)) && entry.originalSize <= MAX_SOURCE_BYTES,
    });
  } catch {
    throw new InvalidZipError();
  }

  const byPath = new Map(Object.entries(unzipped).map(([name, data]) => [normalizeZipPath(name), data]));
  return wantedPaths.map((requested) => {
    const path = normalizeZipPath(requested);
    const data = byPath.get(path);
    if (!data) throw new ZipEntryNotFoundError(path || requested);
    return { path, content: decodeSourceText(data, path) };
  });
}
