import { RangeSetBuilder, StateEffect, StateField, type Text } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { setDiagnostics, type Diagnostic } from "@codemirror/lint";
import { CONFLICT_END, CONFLICT_SEP, CONFLICT_START } from "~/utils/merge-markers";

// --- Refactor-suggestion conflict blocks --------------------------------------
// Same line classification as computeConflictLineTypes (merge-markers.ts), but
// painted as line decorations so it follows scrolling/folding natively.
const conflictLine = {
  before: Decoration.line({ class: "cm-conflict-before" }),
  after: Decoration.line({ class: "cm-conflict-after" }),
  marker: Decoration.line({ class: "cm-conflict-marker" }),
};

function buildConflictDecorations(doc: Text): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  let section: "none" | "before" | "after" = "none";

  for (let i = 1; i <= doc.lines; i++) {
    const line = doc.line(i);
    if (line.text === CONFLICT_START) {
      builder.add(line.from, line.from, conflictLine.marker);
      section = "before";
    } else if (line.text === CONFLICT_SEP) {
      builder.add(line.from, line.from, conflictLine.marker);
      section = "after";
    } else if (line.text === CONFLICT_END) {
      builder.add(line.from, line.from, conflictLine.marker);
      section = "none";
    } else if (section !== "none") {
      builder.add(line.from, line.from, conflictLine[section]);
    }
  }
  return builder.finish();
}

export const conflictHighlight = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildConflictDecorations(view.state.doc);
    }
    update(update: ViewUpdate) {
      if (update.docChanged) this.decorations = buildConflictDecorations(update.state.doc);
    }
  },
  { decorations: (plugin) => plugin.decorations }
);

// --- Paste flash ----------------------------------------------------------------
// Briefly highlights the text that was just pasted (fades via the
// .cm-paste-flash CSS animation). The range is read straight off the paste
// transaction, so it's exact even when the paste replaced a selection.
export const clearPasteFlash = StateEffect.define<null>();
const pasteMark = Decoration.mark({ class: "cm-paste-flash" });

export const pasteFlashField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    value = value.map(tr.changes);
    if (tr.effects.some((e) => e.is(clearPasteFlash))) value = Decoration.none;
    if (tr.isUserEvent("input.paste")) {
      const ranges: ReturnType<typeof pasteMark.range>[] = [];
      tr.changes.iterChanges((_fromA, _toA, fromB, toB) => {
        if (toB > fromB) ranges.push(pasteMark.range(fromB, toB));
      });
      if (ranges.length) value = Decoration.set(ranges);
    }
    return value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

export interface PasteSummary {
  chars: number;
  lines: number;
}

// Describes what a paste transaction inserted (null if it inserted nothing).
export function summarizePaste(tr: { changes: { iterChanges: (f: (fromA: number, toA: number, fromB: number, toB: number, inserted: Text) => void) => void } }, doc: Text): PasteSummary | null {
  let chars = 0;
  let from = Infinity;
  let to = -1;
  tr.changes.iterChanges((_fromA, _toA, fromB, toB, inserted) => {
    chars += inserted.length;
    from = Math.min(from, fromB);
    to = Math.max(to, toB);
  });
  if (chars === 0 || to < 0) return null;
  return { chars, lines: doc.lineAt(Math.min(to, doc.length)).number - doc.lineAt(Math.min(from, doc.length)).number + 1 };
}

// --- Static-analysis findings as editor diagnostics ---------------------------
export interface EditorFinding {
  line: number;
  column?: number;
  severity: "error" | "warning" | "info";
  message: string;
  source?: string;
}

// Positions are set once and then map through later edits, so a squiggle stays
// attached to its code as the user keeps typing.
export function findingsToDiagnostics(doc: Text, findings: EditorFinding[]): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  for (const finding of findings) {
    if (finding.line < 1 || finding.line > doc.lines) continue;
    const line = doc.line(finding.line);

    let from: number;
    let to: number;
    if (finding.column) {
      // Underline the word at the reported column.
      from = Math.min(line.from + finding.column - 1, line.to);
      const word = line.text.slice(from - line.from).match(/^[\w$]+/)?.[0];
      to = word ? from + word.length : Math.min(from + 1, line.to);
    } else {
      // No column: underline the line's code, skipping its indentation.
      from = line.from + (line.text.length - line.text.trimStart().length);
      to = line.to;
    }
    diagnostics.push({ from, to: Math.max(from, to), severity: finding.severity, message: finding.message, source: finding.source });
  }
  return diagnostics;
}

export { setDiagnostics };
