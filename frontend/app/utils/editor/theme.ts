import { EditorView } from "@codemirror/view";
import { HighlightStyle } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";

// Every colour here is a CSS variable, so the editor follows the app's
// light/dark toggle with no theme compartment or re-configuration: .dark flips
// the variables and the editor repaints. --cm-* accents (number/function/type)
// are defined per theme in CodeEditorPanel.vue's global style block.
const color = (name: string, alpha?: number) => (alpha === undefined ? `rgb(var(--color-${name}))` : `rgb(var(--color-${name}) / ${alpha})`);

export const editorTheme = EditorView.theme({
  "&": {
    height: "100%",
    color: color("on-surface"),
    backgroundColor: "transparent",
    fontSize: "13px",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    lineHeight: "1.55",
    overflow: "auto",
    scrollbarWidth: "thin",
  },
  ".cm-content": { caretColor: color("on-surface"), padding: "8px 0" },
  ".cm-line": { padding: "0 12px 0 8px" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: color("on-surface"), borderLeftWidth: "2px" },
  ".cm-gutters": {
    backgroundColor: color("surface-container-low"),
    color: color("on-surface-variant", 0.7),
    borderRight: `1px solid ${color("outline-variant")}`,
  },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 10px 0 12px", minWidth: "36px" },
  ".cm-activeLine": { backgroundColor: color("primary", 0.06) },
  ".cm-activeLineGutter": { backgroundColor: color("primary", 0.1), color: color("on-surface") },
  ".cm-selectionBackground": { backgroundColor: `${color("primary", 0.18)} !important` },
  "&.cm-focused .cm-selectionBackground": { backgroundColor: `${color("primary", 0.3)} !important` },
  ".cm-selectionMatch": { backgroundColor: color("primary", 0.16) },
  "&.cm-focused .cm-matchingBracket": { backgroundColor: color("primary", 0.22), outline: `1px solid ${color("primary", 0.55)}` },
  "&.cm-focused .cm-nonmatchingBracket": { backgroundColor: color("error", 0.25) },
  ".cm-foldGutter .cm-gutterElement": { cursor: "pointer", color: color("on-surface-variant"), padding: "0 4px" },
  ".cm-foldPlaceholder": {
    backgroundColor: color("surface-container-highest"),
    border: `1px solid ${color("outline-variant")}`,
    color: color("on-surface-variant"),
    padding: "0 6px",
    borderRadius: "4px",
  },
  ".cm-placeholder": { color: color("on-surface-variant", 0.6) },

  // Find / replace panel
  ".cm-panels": { backgroundColor: color("surface-container"), color: color("on-surface"), borderColor: color("outline-variant") },
  ".cm-panels-top": { borderBottom: `1px solid ${color("outline-variant")}` },
  ".cm-search": { padding: "6px 8px", display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px", fontSize: "12px" },
  ".cm-search input, .cm-search button, .cm-search label": { fontSize: "12px" },
  ".cm-search input.cm-textfield": {
    backgroundColor: color("surface"),
    border: `1px solid ${color("outline-variant")}`,
    borderRadius: "4px",
    padding: "2px 6px",
    color: color("on-surface"),
  },
  ".cm-search button.cm-button": {
    backgroundImage: "none",
    backgroundColor: color("surface-container-high"),
    border: `1px solid ${color("outline-variant")}`,
    borderRadius: "4px",
    padding: "2px 8px",
    color: color("on-surface"),
  },
  ".cm-search button.cm-button:hover": { backgroundColor: color("surface-container-highest") },
  ".cm-searchMatch": { backgroundColor: color("tertiary", 0.28), outline: `1px solid ${color("tertiary", 0.5)}` },
  ".cm-searchMatch-selected": { backgroundColor: color("primary", 0.35) },

  // Autocomplete / lint tooltips
  ".cm-tooltip": {
    backgroundColor: color("surface-container-highest"),
    border: `1px solid ${color("outline-variant")}`,
    color: color("on-surface"),
    borderRadius: "8px",
    overflow: "hidden",
    boxShadow: "0 8px 24px rgba(0,0,0,0.25)",
  },
  ".cm-tooltip-autocomplete > ul": { fontFamily: "inherit", maxHeight: "14em" },
  ".cm-tooltip-autocomplete > ul > li": { padding: "2px 10px" },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: color("primary", 0.16), color: color("on-surface") },
  ".cm-completionMatchedText": { textDecoration: "none", fontWeight: "700", color: color("primary") },
  ".cm-completionDetail": { color: color("on-surface-variant"), fontStyle: "normal", marginLeft: "0.8em" },
  ".cm-diagnostic": { padding: "4px 8px", fontSize: "12px" },
  ".cm-diagnostic-error": { borderLeft: `3px solid ${color("error")}` },
  ".cm-diagnostic-warning": { borderLeft: `3px solid ${color("tertiary")}` },
  ".cm-lintRange-error": { backgroundImage: "none", textDecoration: `underline wavy ${color("error")}`, textUnderlineOffset: "3px" },
  ".cm-lintRange-warning": { backgroundImage: "none", textDecoration: `underline wavy ${color("tertiary")}`, textUnderlineOffset: "3px" },
  ".cm-gutter-lint": { width: "14px" },

  // Refactor-suggestion conflict blocks (see utils/merge-markers.ts)
  ".cm-conflict-before": { backgroundColor: color("error", 0.1), borderLeft: `4px solid ${color("error", 0.7)}` },
  ".cm-conflict-after": { backgroundColor: color("tertiary", 0.1), borderLeft: `4px solid ${color("tertiary", 0.7)}` },
  ".cm-conflict-marker": { backgroundColor: color("secondary", 0.15), borderLeft: `4px solid ${color("secondary", 0.5)}` },
});

const accent = (name: string) => `rgb(var(--cm-${name}))`;

export const editorHighlightStyle = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.definitionKeyword, t.operatorKeyword, t.modifier], color: color("primary"), fontWeight: "600" },
  { tag: [t.string, t.special(t.string), t.regexp, t.escape], color: color("tertiary") },
  { tag: [t.number, t.bool, t.null, t.atom, t.constant(t.name)], color: accent("number") },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: color("on-surface-variant"), fontStyle: "italic" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.function(t.variableName))], color: accent("function") },
  { tag: [t.typeName, t.className, t.namespace, t.definition(t.typeName)], color: accent("type") },
  { tag: [t.propertyName, t.attributeName], color: color("on-surface") },
  { tag: [t.operator, t.punctuation, t.separator, t.bracket], color: color("on-surface-variant") },
  { tag: [t.tagName, t.angleBracket], color: color("primary") },
  { tag: [t.heading, t.strong], fontWeight: "700" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.link, color: color("primary"), textDecoration: "underline" },
  { tag: t.invalid, color: color("error") },
]);
