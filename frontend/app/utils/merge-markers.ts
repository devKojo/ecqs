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

// Finds `before` within `source`, tolerating indentation differences: an
// exact substring match is tried first, but an AI-returned snippet is very
// often dedented (or reindented) relative to the real source it came from -
// e.g. pasted back at column 0 instead of nested three levels deep inside a
// function - which an exact match would reject outright even though the
// code is unambiguously the same. The fallback matches line-by-line with
// each line's leading/trailing whitespace ignored, then returns the ACTUAL
// matched lines from `source` (with their real indentation intact) rather
// than `before` itself, so the conflict block's "ORIGINAL" side always shows
// the user's real code, never the AI's reformatted copy of it.
function locateSnippet(source: string, before: string): { start: number; end: number; matchedText: string } | null {
  const exactIndex = source.indexOf(before);
  if (exactIndex !== -1) return { start: exactIndex, end: exactIndex + before.length, matchedText: before };

  const beforeLines = before.replace(/\n$/, "").split("\n");
  const normalizedBefore = beforeLines.map((line) => line.trim());
  if (normalizedBefore.every((line) => line === "")) return null;

  const sourceLines = source.split("\n");
  const lineStartOffsets: number[] = [];
  let offset = 0;
  for (const line of sourceLines) {
    lineStartOffsets.push(offset);
    offset += line.length + 1; // +1 for the newline consumed by split("\n")
  }

  for (let i = 0; i + normalizedBefore.length <= sourceLines.length; i++) {
    let matches = true;
    for (let j = 0; j < normalizedBefore.length; j++) {
      if (sourceLines[i + j]!.trim() !== normalizedBefore[j]) {
        matches = false;
        break;
      }
    }
    if (!matches) continue;

    const lastLineIndex = i + normalizedBefore.length - 1;
    const start = lineStartOffsets[i]!;
    const end = lineStartOffsets[lastLineIndex]! + sourceLines[lastLineIndex]!.length;
    return { start, end, matchedText: source.slice(start, end) };
  }

  return null;
}

// Inserts one conflict block in place of the first occurrence of `before`
// within `source` (see locateSnippet for the whitespace-tolerant matching
// rules). Returns null if `before` can't be located at all - e.g. the
// editor's content has genuinely changed since the refactor suggestion was
// generated - so the caller can surface that explicitly instead of silently
// inserting markers in the wrong place.
export function insertConflictMarkers(source: string, before: string, after: string): string | null {
  const located = locateSnippet(source, before);
  if (!located) return null;

  const { start, end, matchedText } = located;
  const block = `${CONFLICT_START}\n${matchedText}\n${CONFLICT_SEP}\n${after}\n${CONFLICT_END}`;
  return source.slice(0, start) + block + source.slice(end);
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
