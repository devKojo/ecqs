// Mimics a git merge conflict's textual markers, so applying an AI refactor
// suggestion to the live editor feels like resolving a conflict in an IDE:
// the original and refactored snippets sit side by side in the source, and
// the user explicitly accepts one before the code is "clean" again.
export const CONFLICT_START = "<<<<<<< ORIGINAL";
export const CONFLICT_SEP = "=======";
export const CONFLICT_END = ">>>>>>> AI REFACTOR";

const CONFLICT_BLOCK_PATTERN = new RegExp(
  `${CONFLICT_START}\\n([\\s\\S]*?)\\n${CONFLICT_SEP}\\n([\\s\\S]*?)\\n${CONFLICT_END}`,
  "g"
);

// Inserts one conflict block in place of the first exact occurrence of
// `before` within `source`. Returns null if `before` can't be found
// verbatim - e.g. the editor's content has changed since the refactor
// suggestion was generated - so the caller can surface that explicitly
// instead of silently inserting markers in the wrong place.
export function insertConflictMarkers(source: string, before: string, after: string): string | null {
  const index = source.indexOf(before);
  if (index === -1) return null;

  const block = `${CONFLICT_START}\n${before}\n${CONFLICT_SEP}\n${after}\n${CONFLICT_END}`;
  return source.slice(0, index) + block + source.slice(index + before.length);
}

export function hasConflictMarkers(code: string): boolean {
  return code.includes(CONFLICT_START);
}

// Resolves every conflict block in `code` by keeping only the chosen side
// and stripping the markers - "accept current" (original) or "accept
// incoming" (refactored), same vocabulary as VS Code's merge editor.
export function resolveConflictMarkers(code: string, accept: "original" | "refactored"): string {
  return code.replace(CONFLICT_BLOCK_PATTERN, (_match, originalText: string, refactoredText: string) =>
    accept === "original" ? originalText : refactoredText
  );
}

export type ConflictLineType = "marker" | "before" | "after" | null;

// Per-line classification of an editor's current code, so the editor can
// paint a distinct background behind the original ("before") lines, the
// suggested ("after") lines, and the marker lines themselves - the same
// line-by-line indexing the line-number gutter already uses, so the two
// stay pixel-aligned for free.
export function computeConflictLineTypes(code: string): ConflictLineType[] {
  const lines = code.split("\n");
  const types: ConflictLineType[] = new Array(lines.length).fill(null);
  let state: "none" | "before" | "after" = "none";

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line === CONFLICT_START) {
      types[i] = "marker";
      state = "before";
    } else if (line === CONFLICT_SEP) {
      types[i] = "marker";
      state = "after";
    } else if (line === CONFLICT_END) {
      types[i] = "marker";
      state = "none";
    } else if (state !== "none") {
      types[i] = state;
    }
  }

  return types;
}
