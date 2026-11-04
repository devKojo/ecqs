// Finds a refactor suggestion's quoted "before" text in the source. This is the same matching the Workspace applies when
// it inserts a suggestion (frontend/app/utils/merge-markers.ts locateSnippet): an exact substring first, then a
// line-by-line match that ignores each line's leading and trailing whitespace. The Trace calls it to say, per
// suggestion, whether the text can be found and so whether the suggestion can be applied.
export type LocateKind = "exact" | "tolerant";

export function locateSnippet(source: string, before: string): { kind: LocateKind; line: number } | null {
  const exactIndex = source.indexOf(before);
  if (exactIndex !== -1) return { kind: "exact", line: source.slice(0, exactIndex).split("\n").length };

  const normalizedBefore = before
    .replace(/\n$/, "")
    .split("\n")
    .map((line) => line.trim());
  if (normalizedBefore.every((line) => line === "")) return null;

  const sourceLines = source.split("\n");
  for (let i = 0; i + normalizedBefore.length <= sourceLines.length; i++) {
    let matches = true;
    for (let j = 0; j < normalizedBefore.length; j++) {
      if (sourceLines[i + j]!.trim() !== normalizedBefore[j]) {
        matches = false;
        break;
      }
    }
    if (matches) return { kind: "tolerant", line: i + 1 };
  }
  return null;
}
