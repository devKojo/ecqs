import MarkdownIt from "markdown-it";
import type { Token } from "markdown-it";
import katex from "katex";

// Renders the platform's technical documentation (docs/TECHNICAL_DOCUMENTATION.md) for the /docs page.
// Pure and DOM-free so it can run during SSR and be checked outside the browser.

export interface DocsTocItem {
  id: string;
  text: string;
  level: 2 | 3;
}

export interface DocsSection {
  id: string;
  title: string;
  /** Title of the h2 this section belongs to (equal to `title` for an h2). */
  parent: string;
  /** Plain text of the section body, used by search. */
  text: string;
}

export interface DocsMeta {
  title: string;
  version: string | null;
  date: string | null;
}

export interface RenderedDocs {
  html: string;
  toc: DocsTocItem[];
  sections: DocsSection[];
  /** Mermaid sources, in document order; each appears in `html` as a `.doc-diagram` with a matching `data-index`. */
  diagrams: string[];
  meta: DocsMeta;
}

// GitHub-compatible slug, so links written as `#68-specification-vs-implementation` resolve.
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s/g, "-");
}

const MATH_OPEN = "";
const MATH_CLOSE = "";
const mathToken = (n: number) => `${MATH_OPEN}M${n}${MATH_CLOSE}`;
const MATH_TOKEN_RE = new RegExp(`${MATH_OPEN}M(\\d+)${MATH_CLOSE}`, "g");
const MATH_PARAGRAPH_RE = new RegExp(`<p>${MATH_OPEN}M(\\d+)${MATH_CLOSE}</p>`, "g");

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

interface MathItem {
  source: string;
  display: boolean;
}

// Math is lifted out before markdown-it runs (so `|`, `_` and `*` inside formulas can't be
// misread as table cells or emphasis) and put back, rendered by KaTeX, afterwards. Fenced
// and inline code are protected first so `$` inside code is never treated as math.
function extractMath(source: string): { text: string; items: MathItem[] } {
  const items: MathItem[] = [];
  const codeParts: string[] = [];
  const codeToken = (n: number) => `${MATH_OPEN}C${n}${MATH_CLOSE}`;

  let text = source.replace(/^```[^\n]*\n[\s\S]*?^```[ \t]*$/gm, (m) => codeToken(codeParts.push(m) - 1));
  text = text.replace(/`[^`\n]+`/g, (m) => codeToken(codeParts.push(m) - 1));

  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_m, body: string) => mathToken(items.push({ source: body.trim(), display: true }) - 1));
  text = text.replace(/(?<![\\$\w])\$([^$\n]+?)\$(?![\w$])/g, (_m, body: string) => mathToken(items.push({ source: body.trim(), display: false }) - 1));

  const codeRe = new RegExp(`${MATH_OPEN}C(\\d+)${MATH_CLOSE}`, "g");
  text = text.replace(codeRe, (_m, n: string) => codeParts[Number(n)]!);
  return { text, items };
}

function renderKatex(item: MathItem): string {
  try {
    return katex.renderToString(item.source, { displayMode: item.display, throwOnError: false, strict: "ignore", trust: false });
  } catch {
    return `<code>${escapeHtml(item.source)}</code>`;
  }
}

// The LaTeX source travels with the rendered formula (`data-tex`) so the page can copy it.
// A block formula gets a copy button; an inline one copies when clicked.
const copyButton = (kind: string, label: string, text: string) =>
  `<button type="button" class="doc-copy" data-pdf-hide data-copy="${kind}" title="${label}" aria-label="${label}"><span class="material-symbols-outlined" aria-hidden="true">content_copy</span>${text}</button>`;

function renderMathBlock(item: MathItem): string {
  return `<div class="doc-math-block" data-tex="${escapeHtml(item.source)}">${copyButton("tex", "Copy LaTeX", "")}<div class="doc-math">${renderKatex(item)}</div></div>`;
}

function renderMathInline(item: MathItem): string {
  return `<span class="doc-math-inline" data-tex="${escapeHtml(item.source)}" title="Click to copy LaTeX">${renderKatex(item)}</span>`;
}

function inlineText(token: Token | undefined): string {
  if (!token?.children) return token?.content ?? "";
  return token.children
    .filter((c) => c.type === "text" || c.type === "code_inline")
    .map((c) => c.content)
    .join("");
}

export function renderDocs(source: string): RenderedDocs {
  const { text, items } = extractMath(source);
  const plain = (value: string) => value.replace(MATH_TOKEN_RE, (_m, n: string) => items[Number(n)]?.source ?? "");

  const md = new MarkdownIt({ html: false, linkify: true, typographer: false });

  const toc: DocsTocItem[] = [];
  const sections: DocsSection[] = [];
  const diagrams: string[] = [];
  const meta: DocsMeta = { title: "Technical Documentation", version: null, date: null };

  // ---- core pass: ids, TOC, search sections, and removal of content the page replaces ----
  md.core.ruler.push("docs_structure", (state) => {
    const tokens = state.tokens;
    const used = new Map<string, number>();
    const uniqueId = (base: string) => {
      const n = used.get(base) ?? 0;
      used.set(base, n + 1);
      return n === 0 ? base : `${base}-${n}`;
    };

    const kept: Token[] = [];
    let current: DocsSection | null = null;
    let currentH2 = "";
    let skippingToc = false;
    let seenTitle = false;

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]!;

      if (token.type === "heading_open") {
        const level = Number(token.tag.slice(1));
        const inline = tokens[i + 1];
        const headingText = plain(inlineText(inline));

        // The first h1 is the page title (shown in the page header), not repeated in the body.
        if (level === 1 && !seenTitle) {
          seenTitle = true;
          meta.title = headingText;
          i += 2; // inline + heading_close
          continue;
        }
        // The in-document table of contents is replaced by the page's own sidebar.
        if (level === 2 && /^table of contents$/i.test(headingText)) {
          skippingToc = true;
          i += 2;
          continue;
        }
        skippingToc = false;

        if (level === 2 || level === 3) {
          const id = uniqueId(slugify(headingText));
          token.attrSet("id", id);
          token.meta = { ...(token.meta ?? {}), anchor: id };
          toc.push({ id, text: headingText, level: level as 2 | 3 });
          if (level === 2) currentH2 = headingText;
          current = { id, title: headingText, parent: level === 2 ? headingText : currentH2, text: "" };
          sections.push(current);
        }
        kept.push(token);
        continue;
      }

      if (skippingToc) {
        if (token.type === "hr") skippingToc = false; // the TOC ends at the next rule
        continue;
      }

      if (token.type === "inline" && current) current.text += ` ${plain(token.content)}`;
      if (token.type === "fence" && token.info.trim() !== "mermaid" && current) current.text += ` ${token.content}`;

      kept.push(token);
    }

    // Version/date for the page header, read from the metadata table's rows (cells: label, value).
    for (let i = 0; i < kept.length - 3; i++) {
      const cell = kept[i];
      if (cell?.type !== "inline") continue;
      const label = cell.content.replace(/\*/g, "").trim().toLowerCase();
      const value = kept[i + 3]?.type === "inline" ? plain(kept[i + 3]!.content).trim() : "";
      if (label === "document version" && value) meta.version = value;
      if (label === "date" && value) meta.date = value;
    }

    state.tokens = kept;
    for (const s of sections) s.text = s.text.replace(/\s+/g, " ").trim();
  });

  // ---- renderers ----
  md.renderer.rules.heading_open = (tokens, idx, options, _env, self) => {
    const token = tokens[idx]!;
    const id = token.meta?.anchor as string | undefined;
    const open = self.renderToken(tokens, idx, options);
    return id ? `${open}<a class="doc-anchor" href="#${id}" aria-label="Link to this section">#</a>` : open;
  };

  md.renderer.rules.fence = (tokens, idx) => {
    const token = tokens[idx]!;
    const lang = token.info.trim().split(/\s+/)[0] ?? "";
    if (lang === "mermaid") {
      const index = diagrams.push(token.content) - 1;
      const tools = `<div class="doc-tools" data-pdf-hide>${copyButton("mermaid", "Copy diagram source (Mermaid)", "Source")}${copyButton("svg", "Copy diagram as SVG", "SVG")}</div>`;
      return `<figure class="doc-figure" data-index="${index}">${tools}<div class="doc-diagram" data-index="${index}" role="img" aria-label="Diagram"><pre class="doc-diagram-source"><code>${escapeHtml(token.content)}</code></pre></div></figure>\n`;
    }
    return `<pre class="doc-code"><code${lang ? ` class="language-${escapeHtml(lang)}"` : ""}>${escapeHtml(token.content)}</code></pre>\n`;
  };

  md.renderer.rules.table_open = () => '<div class="doc-table-wrap"><table>\n';
  md.renderer.rules.table_close = () => "</table></div>\n";

  // Links: in-page anchors stay links, http(s) opens in a new tab, and links to repository files
  // (which don't exist on the platform) are shown as plain references instead of dead links.
  const linkKinds: ("anchor" | "app" | "external" | "ref")[] = [];
  md.renderer.rules.link_open = (tokens, idx, options, _env, self) => {
    const token = tokens[idx]!;
    const href = String(token.attrGet("href") ?? "");
    if (href.startsWith("#")) {
      linkKinds.push("anchor");
      return self.renderToken(tokens, idx, options);
    }
    if (/^\/(?!\/)/.test(href)) {
      // A page of the platform itself (e.g. /docs/repo-analysis); the page navigates with the router.
      linkKinds.push("app");
      return self.renderToken(tokens, idx, options);
    }
    if (/^https?:\/\//i.test(href)) {
      linkKinds.push("external");
      token.attrSet("target", "_blank");
      token.attrSet("rel", "noopener noreferrer");
      return self.renderToken(tokens, idx, options);
    }
    linkKinds.push("ref");
    return `<span class="doc-ref" title="Repository file: ${escapeHtml(href)}">`;
  };
  md.renderer.rules.link_close = (tokens, idx, options, _env, self) => (linkKinds.pop() === "ref" ? "</span>" : self.renderToken(tokens, idx, options));

  const rendered = md.render(text);
  const withMath = rendered
    .replace(MATH_PARAGRAPH_RE, (_m, n: string) => renderMathBlock(items[Number(n)]!))
    .replace(MATH_TOKEN_RE, (_m, n: string) => renderMathInline(items[Number(n)]!));

  // Each chapter (everything from one h2 to the next) is its own <section>, so the PDF export can
  // capture them one at a time instead of rendering the whole document as a single huge image.
  const html = withMath
    .split(/(?=<h2 )/)
    .filter((part) => part.trim())
    .map((part) => `<section class="doc-chapter">${part}</section>`)
    .join("\n");

  return { html, toc, sections, diagrams, meta };
}

// ---- search ----

export interface DocsSearchResult {
  id: string;
  title: string;
  parent: string;
  /** HTML-safe snippet with matches wrapped in <mark>. */
  snippet: string;
}

function highlight(text: string, terms: string[]): string {
  let out = escapeHtml(text);
  for (const term of terms) {
    const safe = escapeHtml(term).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`(${safe})`, "ig"), "<mark>$1</mark>");
  }
  return out;
}

// Every term must appear in the section (title or body); title hits rank above body hits.
export function searchDocs(sections: DocsSection[], query: string, limit = 8): DocsSearchResult[] {
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 1);
  if (terms.length === 0) return [];

  const scored: { section: DocsSection; score: number }[] = [];
  for (const section of sections) {
    const title = section.title.toLowerCase();
    const body = section.text.toLowerCase();
    let score = 0;
    let all = true;
    for (const term of terms) {
      const inTitle = title.includes(term);
      const inBody = body.includes(term);
      if (!inTitle && !inBody) {
        all = false;
        break;
      }
      score += (inTitle ? 5 : 0) + (inBody ? 1 : 0);
    }
    if (all) scored.push({ section, score });
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ section }) => {
      const body = section.text;
      const at = Math.max(0, body.toLowerCase().indexOf(terms.find((t) => body.toLowerCase().includes(t)) ?? terms[0]!));
      const start = Math.max(0, at - 40);
      const slice = body.slice(start, start + 140);
      const snippet = `${start > 0 ? "…" : ""}${slice}${start + 140 < body.length ? "…" : ""}`;
      return { id: section.id, title: section.title, parent: section.parent, snippet: highlight(snippet, terms) };
    });
}
