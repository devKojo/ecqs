// Lightweight regex-based import extraction for the repo-wide dependency
// graph (repo-wide-scan.ts's buildRepoWideDependencyGraph), which runs over
// every file in the repo rather than just the sampled ~40 - full tree-sitter
// parsing (as architecture-signals.ts does for the sampled set) would be
// needlessly expensive at that scale for something that only needs import
// EDGES, not full structural info. Java/Go/C# import absolute package
// paths that don't map onto a relative file path, so they're intentionally
// unhandled here - same documented limitation as the sampled-file graph.
const IMPORT_PATTERNS: { extensions: string[]; patterns: RegExp[] }[] = [
  {
    extensions: [".ts", ".tsx", ".js", ".jsx"],
    patterns: [/(?:^|\s)import\s+(?:[\s\S]*?\s+from\s+)?['"](\.[^'"]+)['"]/gm, /require\(\s*['"](\.[^'"]+)['"]\s*\)/gm],
  },
  {
    extensions: [".py"],
    patterns: [/^\s*from\s+(\.[\w.]*)\s+import/gm, /^\s*import\s+(\.[\w.]*)/gm],
  },
  {
    extensions: [".c", ".h", ".cpp", ".cc", ".cxx", ".hpp", ".hxx"],
    patterns: [/^\s*#include\s+"([^"]+)"/gm],
  },
];

function extensionOf(filePath: string): string {
  const idx = filePath.lastIndexOf(".");
  return idx === -1 ? "" : filePath.slice(idx);
}

// Python relative imports are dot-prefixed with no slashes (one leading dot
// = current package, each extra dot = one more parent level), unlike JS's
// explicit "./"/"../" - translate to the same slash form resolveRelativeImport
// (architecture-signals.ts) already understands, so both languages share one
// resolver.
function normalizePythonSpecifier(specifier: string): string {
  const dotMatch = /^(\.+)(.*)$/.exec(specifier);
  if (!dotMatch) return specifier;
  const [, dots, rest] = dotMatch as unknown as [string, string, string];
  const upLevels = dots.length - 1;
  const prefix = upLevels > 0 ? "../".repeat(upLevels) : "./";
  return prefix + rest.replace(/^\.+/, "").replace(/\./g, "/");
}

// Returns the raw import specifiers found in `content` - relative paths
// (JS/TS/Python) or quoted include paths (C/C++), unresolved against any
// file set. Callers resolve these into graph edges via
// architecture-signals.ts's resolveRelativeImport against their own path set.
export function extractImportSpecifiers(filePath: string, content: string): string[] {
  const ext = extensionOf(filePath);
  const config = IMPORT_PATTERNS.find((c) => c.extensions.includes(ext));
  if (!config) return [];

  const specifiers: string[] = [];
  for (const pattern of config.patterns) {
    for (const match of content.matchAll(pattern)) {
      if (match[1]) specifiers.push(ext === ".py" ? normalizePythonSpecifier(match[1]) : match[1]);
    }
  }
  return specifiers;
}
