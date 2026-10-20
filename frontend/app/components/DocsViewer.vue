<script setup lang="ts">
import "katex/dist/katex.min.css";

// Renders one authored Markdown document (docs/*.md) with its contents, search, copy tools and PDF export.
// The documentation pages (/docs, /docs/repo-analysis) are thin wrappers that pass their source in.
const props = defineProps<{
  source: string;
  /** Short heading above the title. */
  kicker: string;
  intro: string;
  /** Shown as a banner under the header (e.g. "not part of this release"). */
  notice?: string;
  pdfFilename: string;
}>();

const doc = renderDocs(props.source);
useHead({ title: `${doc.meta.title} | ECQS` });

const route = useRoute();
const { theme } = useTheme();

const DOC_TABS = [
  { to: "/docs", label: "Platform" },
  { to: "/docs/repo-analysis", label: "Repo Analysis", note: "not in this release" },
];
const toast = useToast();
const { copy } = useClipboardCopy();

const contentRef = ref<HTMLElement | null>(null);
// Full-size view of a diagram (the inline ones are scaled to the column width).
const zoomed = ref<string | null>(null);
const searchInput = ref<HTMLInputElement | null>(null);

// ---- reading time -----------------------------------------------------------------------
const WORDS_PER_MINUTE = 220;
const readingMinutes = Math.max(1, Math.round(doc.sections.reduce((n, s) => n + s.text.split(/\s+/).length, 0) / WORDS_PER_MINUTE));

// ---- navigation -------------------------------------------------------------------------
const activeId = ref<string>(doc.toc[0]?.id ?? "");
const tocOpen = ref(false);

const activeParentId = computed(() => {
  const index = doc.toc.findIndex((t) => t.id === activeId.value);
  for (let i = index; i >= 0; i--) if (doc.toc[i]!.level === 2) return doc.toc[i]!.id;
  return doc.toc[0]?.id ?? "";
});

// The grouped contents: each h2 with its h3 children (children are only expanded for the section being read).
const tocGroups = computed(() => {
  const groups: { head: (typeof doc.toc)[number]; children: typeof doc.toc }[] = [];
  for (const item of doc.toc) {
    if (item.level === 2) groups.push({ head: item, children: [] });
    else groups[groups.length - 1]?.children.push(item);
  }
  return groups;
});

function scroller(): HTMLElement | null {
  // The app layout scrolls <main>, not the window.
  return document.querySelector("main");
}

function scrollToId(id: string, options: { smooth?: boolean; updateHash?: boolean } = {}) {
  const { smooth = true, updateHash = true } = options;
  const el = document.getElementById(id);
  if (!el) return;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView({ behavior: smooth && !reduceMotion ? "smooth" : "auto", block: "start" });
  activeId.value = id;
  tocOpen.value = false;
  if (updateHash) history.replaceState(history.state, "", `#${id}`);
}

let frame = 0;
function updateActiveFromScroll() {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    const container = scroller();
    if (!container) return;
    showTop.value = container.scrollTop > 600;
    const threshold = container.getBoundingClientRect().top + 96;
    let current = doc.toc[0]?.id ?? "";
    for (const item of doc.toc) {
      const el = document.getElementById(item.id);
      if (!el) continue;
      if (el.getBoundingClientRect().top <= threshold) current = item.id;
      else break;
    }
    activeId.value = current;
  });
}

const showTop = ref(false);

function onTocToggle(event: Event) {
  tocOpen.value = (event.target as HTMLDetailsElement).open;
}

function backToTop() {
  scroller()?.scrollTo({ top: 0, behavior: "smooth" });
}

// In-page links and heading anchors: scroll the layout's container ourselves (the router's own hash
// handling scrolls the window), and let the "#" next to a heading copy a shareable link.
function openDiagram(event: Event) {
  const diagram = (event.target as HTMLElement).closest<HTMLElement>(".doc-diagram.is-rendered");
  if (!diagram) return false;
  zoomed.value = diagram.innerHTML;
  return true;
}

async function copyText(text: string, message: string) {
  await copy(text);
  toast.push(message, { tone: "success", duration: 2000 });
}

// The copy buttons next to formulas and diagrams (data-copy = tex | mermaid | svg).
async function onCopyButton(button: HTMLElement) {
  const kind = button.dataset.copy;
  if (kind === "tex") {
    const tex = button.closest<HTMLElement>(".doc-math-block")?.dataset.tex;
    if (tex) await copyText(tex, "LaTeX copied");
  } else {
    const figure = button.closest<HTMLElement>(".doc-figure");
    const index = Number(figure?.dataset.index);
    if (kind === "mermaid" && doc.diagrams[index]) {
      await copyText(doc.diagrams[index]!, "Diagram source (Mermaid) copied");
    } else if (kind === "svg") {
      const svg = figure?.querySelector(".doc-diagram svg")?.outerHTML;
      if (svg) await copyText(svg, "Diagram SVG copied");
      else toast.push("The diagram isn't drawn yet — copy its source instead", { tone: "error" });
    } else return;
  }
  button.classList.add("is-copied");
  setTimeout(() => button.classList.remove("is-copied"), 1200);
}

async function onContentClick(event: MouseEvent) {
  const target = event.target as HTMLElement;

  const button = target.closest<HTMLElement>("[data-copy]");
  if (button) {
    await onCopyButton(button);
    return;
  }

  // A click on an inline formula copies its LaTeX, unless the reader is selecting text.
  const inline = target.closest<HTMLElement>(".doc-math-inline");
  if (inline?.dataset.tex && !window.getSelection()?.toString()) {
    await copyText(inline.dataset.tex, "LaTeX copied");
    return;
  }

  if (openDiagram(event)) return;
  const link = target.closest<HTMLAnchorElement>("a");
  if (!link) return;
  const href = link.getAttribute("href") ?? "";

  // Another documentation page (or a section of the one we're on).
  if (/^\/(?!\/)/.test(href)) {
    event.preventDefault();
    const url = new URL(href, location.origin);
    if (url.pathname === route.path && url.hash) scrollToId(decodeURIComponent(url.hash.slice(1)));
    else await navigateTo({ path: url.pathname, hash: url.hash });
    return;
  }

  if (!href.startsWith("#")) return;
  event.preventDefault();
  const id = decodeURIComponent(href.slice(1));
  scrollToId(id);
  if (link.classList.contains("doc-anchor")) {
    await copy(`${location.origin}${location.pathname}#${id}`);
    toast.push("Link to this section copied", { tone: "success", duration: 2000 });
  }
}

// ---- search -----------------------------------------------------------------------------
const query = ref("");
const searchOpen = ref(false);
const highlighted = ref(0);
const results = computed(() => searchDocs(doc.sections, query.value));

watch(results, () => (highlighted.value = 0));

function openResult(id: string) {
  searchOpen.value = false;
  query.value = "";
  scrollToId(id);
}

function onSearchKey(event: KeyboardEvent) {
  if (event.key === "Escape") {
    query.value = "";
    searchOpen.value = false;
    searchInput.value?.blur();
  } else if (event.key === "ArrowDown") {
    event.preventDefault();
    highlighted.value = Math.min(results.value.length - 1, highlighted.value + 1);
  } else if (event.key === "ArrowUp") {
    event.preventDefault();
    highlighted.value = Math.max(0, highlighted.value - 1);
  } else if (event.key === "Enter" && results.value[highlighted.value]) {
    event.preventDefault();
    openResult(results.value[highlighted.value]!.id);
  }
}

// "/" jumps to search from anywhere on the page (as long as the user isn't already typing).
function onGlobalKey(event: KeyboardEvent) {
  if (event.key === "Escape" && zoomed.value) {
    zoomed.value = null;
    return;
  }
  const target = event.target as HTMLElement | null;
  const typing = target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable);
  if (event.key === "/" && !typing && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    searchInput.value?.focus();
  }
}

// ---- diagrams (Mermaid, loaded on demand) ------------------------------------------------
const diagramStatus = ref<"idle" | "rendering" | "done" | "partial">("idle");
let mermaidModule: typeof import("mermaid").default | null = null;
let renderRun = 0;

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

async function renderDiagrams() {
  const nodes = [...(contentRef.value?.querySelectorAll<HTMLElement>(".doc-diagram") ?? [])];
  if (nodes.length === 0) return;
  const run = ++renderRun;
  diagramStatus.value = "rendering";
  try {
    mermaidModule ??= (await import("mermaid")).default;
    mermaidModule.initialize({
      startOnLoad: false,
      securityLevel: "strict",
      theme: theme.value === "dark" ? "dark" : "default",
      fontFamily: "Inter, sans-serif",
      htmlLabels: false,
      flowchart: { htmlLabels: false },
    });
  } catch (err) {
    console.error("Couldn't load the diagram renderer", err);
    diagramStatus.value = "partial";
    return;
  }

  let failed = 0;
  for (const node of nodes) {
    if (run !== renderRun) return; // a newer render (theme change) took over
    const index = Number(node.dataset.index);
    const id = `doc-diagram-${index}-${run}`;
    try {
      const { svg } = await mermaidModule.render(id, doc.diagrams[index]!);
      node.innerHTML = svg;
      node.classList.add("is-rendered");
      node.classList.remove("is-failed");
      node.tabIndex = 0;
      node.title = "Click to enlarge";
    } catch (err) {
      failed += 1;
      console.error(`Diagram ${index} failed to render`, err);
      document.getElementById(`d${id}`)?.remove(); // Mermaid leaves an error graphic behind
      node.classList.add("is-failed");
      node.innerHTML = `<p class="doc-diagram-error">This diagram couldn't be drawn. Its source is shown instead.</p><pre class="doc-code"><code>${escapeHtml(doc.diagrams[index]!)}</code></pre>`;
    }
  }
  diagramStatus.value = failed ? "partial" : "done";
}

watch(theme, () => renderDiagrams());

// ---- PDF export ----------------------------------------------------------------------------
// Chapters are captured one by one. The PDF is always light, so in the dark theme the diagrams
// are drawn again with the light palette and swapped into the captured copy (the page is untouched).
const exporting = ref(false);
const exportProgress = ref("");

async function lightDiagramSvgs(): Promise<string[]> {
  mermaidModule ??= (await import("mermaid")).default;
  const config = { startOnLoad: false, securityLevel: "strict" as const, fontFamily: "Inter, sans-serif", htmlLabels: false, flowchart: { htmlLabels: false } };
  mermaidModule.initialize({ ...config, theme: "default" });
  const svgs: string[] = [];
  try {
    for (let i = 0; i < doc.diagrams.length; i++) {
      try {
        svgs.push((await mermaidModule.render(`doc-light-${i}-${Date.now()}`, doc.diagrams[i]!)).svg);
      } catch {
        svgs.push("");
      }
    }
  } finally {
    mermaidModule.initialize({ ...config, theme: theme.value === "dark" ? "dark" : "default" });
  }
  return svgs;
}

async function exportPdf() {
  if (exporting.value) return;
  const chapters = [...(contentRef.value?.querySelectorAll<HTMLElement>(".doc-chapter") ?? [])];
  if (chapters.length === 0) return;
  exporting.value = true;
  exportProgress.value = "Preparing…";
  try {
    while (diagramStatus.value === "rendering") await new Promise((resolve) => setTimeout(resolve, 100));
    const light = theme.value === "dark" ? await lightDiagramSvgs() : null;
    await exportSectionsToPdf({
      elements: chapters,
      filename: props.pdfFilename,
      title: doc.meta.title,
      subtitleLines: [[doc.meta.version && `Version ${doc.meta.version}`, doc.meta.date && `Updated ${doc.meta.date}`].filter(Boolean).join("  ·  ")].filter(Boolean),
      extraCss: ".doc-chapter h2 { margin-top: 1rem !important; } .doc-content { color: #111827 !important; }",
      beforeCapture: (root) => {
        if (!light) return;
        root.querySelectorAll<HTMLElement>(".doc-diagram[data-index]").forEach((node) => {
          const svg = light[Number(node.dataset.index)];
          if (svg) node.innerHTML = svg;
        });
      },
      onProgress: (done, total) => (exportProgress.value = done >= total ? "Saving…" : `Chapter ${done + 1} of ${total}`),
    });
  } finally {
    exporting.value = false;
    exportProgress.value = "";
  }
}

onMounted(() => {
  scroller()?.addEventListener("scroll", updateActiveFromScroll, { passive: true });
  window.addEventListener("keydown", onGlobalKey);
  renderDiagrams().then(() => {
    // Diagrams change the page height, so jump to a deep link only once they have settled.
    const hash = decodeURIComponent(location.hash.slice(1));
    if (hash) scrollToId(hash, { smooth: false, updateHash: false });
    updateActiveFromScroll();
  });
  const hash = decodeURIComponent(location.hash.slice(1));
  if (hash) nextTick(() => scrollToId(hash, { smooth: false, updateHash: false }));
});

onBeforeUnmount(() => {
  scroller()?.removeEventListener("scroll", updateActiveFromScroll);
  window.removeEventListener("keydown", onGlobalKey);
  cancelAnimationFrame(frame);
  renderRun += 1;
});
</script>

<template>
  <div class="doc-page mx-auto max-w-[1180px]">
    <!-- Header -->
    <header class="mb-6 space-y-4 doc-no-print-border">
      <div class="flex flex-wrap items-start justify-between gap-4">
        <div class="min-w-0">
          <p class="text-label-caps font-label-caps uppercase tracking-wider text-primary">{{ kicker }}</p>
          <h1 class="font-display-lg text-display-lg text-on-surface">{{ doc.meta.title }}</h1>
          <p class="mt-1 text-body-sm text-on-surface-variant">{{ intro }}</p>
          <p class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-on-surface-variant">
            <span v-if="doc.meta.version">Version {{ doc.meta.version }}</span>
            <span v-if="doc.meta.date">Updated {{ doc.meta.date }}</span>
            <span>{{ readingMinutes }} min read</span>
            <span>{{ doc.toc.filter((t) => t.level === 2).length }} chapters</span>
          </p>
        </div>
        <button
          type="button"
          class="doc-print-hide flex shrink-0 items-center gap-2 rounded-lg border border-outline-variant px-3 py-2 text-body-sm font-medium text-on-surface-variant transition-colors hover:bg-surface-container-high disabled:cursor-wait disabled:opacity-70"
          title="Download this documentation as a PDF"
          :disabled="exporting"
          :aria-busy="exporting"
          @click="exportPdf"
        >
          <span class="material-symbols-outlined text-[18px]" :class="{ 'animate-spin': exporting }">{{ exporting ? "progress_activity" : "picture_as_pdf" }}</span>
          {{ exporting ? exportProgress : "Export PDF" }}
        </button>
      </div>

      <nav class="doc-print-hide flex flex-wrap gap-2" aria-label="Documentation sections">
        <NuxtLink
          v-for="tab in DOC_TABS"
          :key="tab.to"
          :to="tab.to"
          class="flex items-center gap-2 rounded-full border px-3 py-1 text-body-sm transition-colors"
          :class="route.path === tab.to ? 'border-primary bg-primary/10 font-medium text-primary' : 'border-outline-variant text-on-surface-variant hover:bg-surface-container-high'"
          :aria-current="route.path === tab.to ? 'page' : undefined"
        >
          {{ tab.label }}
          <span v-if="tab.note" class="text-[11px] opacity-70">{{ tab.note }}</span>
        </NuxtLink>
      </nav>

      <p v-if="notice" class="doc-print-hide flex items-start gap-2 rounded-lg border border-outline-variant bg-surface-container px-3 py-2 text-body-sm text-on-surface-variant" role="note">
        <span class="material-symbols-outlined mt-0.5 text-[18px]">info</span>
        {{ notice }}
      </p>

      <!-- Search -->
      <div class="doc-print-hide relative" role="search">
        <span class="material-symbols-outlined pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[20px] text-on-surface-variant">search</span>
        <input
          ref="searchInput"
          v-model="query"
          type="search"
          autocomplete="off"
          placeholder="Search the documentation  ( / )"
          aria-label="Search the documentation"
          aria-controls="doc-search-results"
          :aria-expanded="searchOpen && query.length > 1"
          class="w-full rounded-lg border border-outline-variant bg-surface-container py-2.5 pl-10 pr-4 text-body-md text-on-surface outline-none transition-all focus:border-primary focus:ring-2 focus:ring-primary/20"
          @focus="searchOpen = true"
          @blur="searchOpen = false"
          @input="searchOpen = true"
          @keydown="onSearchKey"
        >
        <ul
          v-if="searchOpen && query.trim().length > 1"
          id="doc-search-results"
          role="listbox"
          class="absolute left-0 right-0 top-full z-30 mt-1 max-h-[26rem] overflow-y-auto rounded-lg border border-outline-variant bg-surface-container-high shadow-lg"
        >
          <li v-if="results.length === 0" class="px-4 py-3 text-body-sm text-on-surface-variant">No sections match “{{ query.trim() }}”.</li>
          <li
            v-for="(result, i) in results"
            :key="result.id"
            role="option"
            :aria-selected="i === highlighted"
            class="cursor-pointer border-b border-outline-variant px-4 py-2.5 last:border-b-0"
            :class="i === highlighted ? 'bg-primary/10' : 'hover:bg-surface-container-highest'"
            @mousedown.prevent="openResult(result.id)"
            @mousemove="highlighted = i"
          >
            <div class="flex items-baseline gap-2">
              <span class="text-body-sm font-medium text-on-surface">{{ result.title }}</span>
              <span v-if="result.parent !== result.title" class="truncate text-[11px] text-on-surface-variant">in {{ result.parent }}</span>
            </div>
            <!-- snippet is escaped by searchDocs; only <mark> is added -->
            <!-- eslint-disable-next-line vue/no-v-html -->
            <p class="mt-0.5 text-[12px] text-on-surface-variant doc-snippet" v-html="result.snippet" />
          </li>
        </ul>
      </div>

      <!-- Contents (small screens) -->
      <details class="doc-print-hide xl:hidden rounded-lg border border-outline-variant bg-surface-container" :open="tocOpen" @toggle="onTocToggle">
        <summary class="flex cursor-pointer items-center gap-2 px-4 py-2.5 text-body-sm font-medium text-on-surface">
          <span class="material-symbols-outlined text-[18px]">toc</span>
          Contents
        </summary>
        <nav aria-label="Contents" class="max-h-[60vh] overflow-y-auto border-t border-outline-variant px-2 py-2">
          <template v-for="group in tocGroups" :key="group.head.id">
            <a
              :href="`#${group.head.id}`"
              class="block rounded px-2 py-1.5 text-body-sm"
              :class="group.head.id === activeParentId ? 'font-medium text-primary' : 'text-on-surface-variant'"
              @click.prevent="scrollToId(group.head.id)"
            >{{ group.head.text }}</a>
          </template>
        </nav>
      </details>
    </header>

    <div class="grid gap-10 xl:grid-cols-[minmax(0,1fr)_17rem]">
      <!-- Content: authored markdown, rendered and escaped by renderDocs (raw HTML in the source is disabled) -->
      <!-- eslint-disable-next-line vue/no-v-html -->
      <article ref="contentRef" class="doc-content min-w-0" @click="onContentClick" @keydown.enter="openDiagram" v-html="doc.html" />

      <!-- Contents (wide screens) -->
      <aside class="doc-print-hide hidden xl:block">
        <nav aria-label="On this page" class="sticky top-2 max-h-[calc(100vh-7rem)] overflow-y-auto pr-2">
          <p class="mb-2 text-label-caps font-label-caps uppercase tracking-wider text-on-surface-variant">On this page</p>
          <ul class="space-y-0.5 border-l border-outline-variant">
            <li v-for="group in tocGroups" :key="group.head.id">
              <a
                :href="`#${group.head.id}`"
                class="-ml-px block border-l-2 py-1 pl-3 text-[13px] leading-snug transition-colors"
                :class="group.head.id === activeParentId ? 'border-primary font-medium text-primary' : 'border-transparent text-on-surface-variant hover:text-on-surface'"
                @click.prevent="scrollToId(group.head.id)"
              >{{ group.head.text }}</a>
              <ul v-if="group.head.id === activeParentId && group.children.length" class="mb-1">
                <li v-for="child in group.children" :key="child.id">
                  <a
                    :href="`#${child.id}`"
                    class="-ml-px block border-l-2 py-0.5 pl-6 text-[12px] leading-snug transition-colors"
                    :class="child.id === activeId ? 'border-primary text-primary' : 'border-transparent text-on-surface-variant hover:text-on-surface'"
                    @click.prevent="scrollToId(child.id)"
                  >{{ child.text }}</a>
                </li>
              </ul>
            </li>
          </ul>
        </nav>
      </aside>
    </div>

    <Teleport to="body">
      <div
        v-if="zoomed"
        class="fixed inset-0 z-[120] flex flex-col gap-3 bg-black/70 p-4 md:p-8"
        role="dialog"
        aria-modal="true"
        aria-label="Diagram, full size"
        @click.self="zoomed = null"
      >
        <div class="flex justify-end">
          <button type="button" class="flex items-center gap-1 rounded-lg border border-outline-variant bg-surface-container-highest px-3 py-1.5 text-body-sm font-medium text-on-surface hover:bg-surface-container-high" @click="zoomed = null">
            <span class="material-symbols-outlined text-[18px]">close</span>
            Close
          </button>
        </div>
        <!-- SVG produced by Mermaid from our own diagram source (securityLevel: strict) -->
        <!-- eslint-disable-next-line vue/no-v-html -->
        <div class="doc-zoom min-h-0 flex-1 overflow-auto rounded-lg border border-outline-variant bg-surface-container-low p-4" v-html="zoomed" />
      </div>
    </Teleport>

    <p v-if="diagramStatus === 'rendering'" class="doc-print-hide fixed bottom-4 left-1/2 z-30 -translate-x-1/2 rounded-full border border-outline-variant bg-surface-container-highest px-4 py-1.5 text-[12px] text-on-surface-variant shadow" role="status">
      <span class="material-symbols-outlined mr-1 animate-spin align-middle text-[14px]">progress_activity</span>
      Drawing diagrams…
    </p>

    <button
      v-if="showTop"
      type="button"
      class="doc-print-hide fixed bottom-6 right-6 z-30 flex h-10 w-10 items-center justify-center rounded-full border border-outline-variant bg-surface-container-highest text-on-surface shadow-lg transition-colors hover:bg-surface-container-high"
      aria-label="Back to top"
      @click="backToTop"
    >
      <span class="material-symbols-outlined">arrow_upward</span>
    </button>
  </div>
</template>

<style>
/* Document typography. Uses the app's design tokens so it follows the light/dark theme. */
.doc-content {
  color: rgb(var(--color-on-surface));
  font-size: 0.95rem;
  line-height: 1.7;
  overflow-wrap: anywhere;
}
.doc-content .doc-chapter:first-child > :first-child { margin-top: 0; }

.doc-content h2,
.doc-content h3,
.doc-content h4 { position: relative; scroll-margin-top: 1rem; font-weight: 700; line-height: 1.3; }
.doc-content h2 {
  margin: 3rem 0 1rem;
  padding-top: 1.5rem;
  border-top: 1px solid rgb(var(--color-outline-variant));
  font-size: 1.6rem;
}
.doc-content h3 { margin: 2.2rem 0 0.75rem; font-size: 1.2rem; }
.doc-content h4 { margin: 1.6rem 0 0.5rem; font-size: 1.02rem; }
.doc-content p { margin: 0.8rem 0; }
.doc-content hr { display: none; } /* chapters are already separated by their heading rule */
.doc-content strong { font-weight: 650; }

.doc-content a { color: rgb(var(--color-primary)); text-decoration: underline; text-underline-offset: 2px; }
.doc-content a:hover { text-decoration-thickness: 2px; }
.doc-content .doc-ref {
  border-bottom: 1px dotted rgb(var(--color-outline));
  color: rgb(var(--color-on-surface-variant));
  cursor: help;
}

/* Heading "#" anchors appear on hover/focus, in the left margin. */
.doc-content .doc-anchor {
  position: absolute;
  left: -1.25rem;
  opacity: 0;
  text-decoration: none;
  color: rgb(var(--color-outline));
  font-weight: 400;
  transition: opacity 0.15s;
}
.doc-content h2:hover .doc-anchor,
.doc-content h3:hover .doc-anchor,
.doc-content .doc-anchor:focus-visible { opacity: 1; }

.doc-content ul,
.doc-content ol { margin: 0.8rem 0; padding-left: 1.4rem; }
.doc-content ul { list-style: disc; }
.doc-content ol { list-style: decimal; }
.doc-content li { margin: 0.25rem 0; }
.doc-content li > ul,
.doc-content li > ol { margin: 0.25rem 0; }

.doc-content blockquote {
  margin: 1.2rem 0;
  padding: 0.6rem 1rem;
  border-left: 3px solid rgb(var(--color-primary));
  background: rgb(var(--color-surface-container));
  border-radius: 0 0.5rem 0.5rem 0;
  color: rgb(var(--color-on-surface-variant));
}
.doc-content blockquote p { margin: 0.4rem 0; }

.doc-content code {
  padding: 0.1rem 0.35rem;
  border-radius: 0.3rem;
  background: rgb(var(--color-surface-container-high));
  font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.84em;
}
.doc-content pre.doc-code {
  margin: 1rem 0;
  padding: 0.9rem 1rem;
  overflow-x: auto;
  border: 1px solid rgb(var(--color-outline-variant));
  border-radius: 0.6rem;
  background: rgb(var(--color-surface-container-lowest));
  line-height: 1.5;
}
.doc-content pre.doc-code code { padding: 0; background: none; font-size: 0.82rem; }

/* Tables scroll horizontally on small screens instead of breaking the layout. */
.doc-content .doc-table-wrap {
  margin: 1.2rem 0;
  overflow-x: auto;
  border: 1px solid rgb(var(--color-outline-variant));
  border-radius: 0.6rem;
}
.doc-content table { width: 100%; border-collapse: collapse; font-size: 0.875rem; line-height: 1.5; overflow-wrap: normal; word-break: normal; }
.doc-content th {
  padding: 0.55rem 0.8rem;
  text-align: left;
  white-space: nowrap;
  background: rgb(var(--color-surface-container-high));
  font-weight: 600;
}
.doc-content td { padding: 0.55rem 0.8rem; vertical-align: top; border-top: 1px solid rgb(var(--color-outline-variant)); min-width: 6rem; }
.doc-content tbody tr:hover { background: rgb(var(--color-surface-container-low)); }
/* A header row with no text (the metadata table) takes no space. */
.doc-content thead:has(th:empty:only-child),
.doc-content thead tr:has(th:empty + th:empty) { display: none; }

/* Copy buttons for formulas and diagrams: shown on hover/focus, always on touch screens. */
.doc-content .doc-copy {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.2rem 0.45rem;
  border: 1px solid rgb(var(--color-outline-variant));
  border-radius: 0.4rem;
  background: rgb(var(--color-surface-container-highest));
  color: rgb(var(--color-on-surface-variant));
  font-size: 0.7rem;
  line-height: 1.2;
  cursor: pointer;
  opacity: 0;
  transition: opacity 0.15s, color 0.15s;
}
.doc-content .doc-copy .material-symbols-outlined { font-size: 14px; }
.doc-content .doc-copy:hover { color: rgb(var(--color-on-surface)); }
.doc-content .doc-copy.is-copied { color: rgb(var(--color-primary)); }
.doc-content .doc-math-block:hover .doc-copy,
.doc-content .doc-math-block:focus-within .doc-copy,
.doc-content .doc-figure:hover .doc-copy,
.doc-content .doc-figure:focus-within .doc-copy,
.doc-content .doc-copy:focus-visible { opacity: 1; }
@media (hover: none) { .doc-content .doc-copy { opacity: 1; } }
.doc-content .doc-math-block,
.doc-content .doc-figure { position: relative; }
.doc-content .doc-math-block > .doc-copy { position: absolute; top: 0.25rem; right: 0.25rem; z-index: 1; }
.doc-content .doc-tools { position: absolute; top: 0.5rem; right: 0.5rem; z-index: 2; display: flex; gap: 0.35rem; }
.doc-content .doc-math-inline { cursor: copy; }
.doc-content .doc-math-inline:hover { background: rgb(var(--color-primary) / 0.12); border-radius: 0.2rem; }

/* Math */
.doc-content .doc-math { margin: 1.1rem 0; overflow-x: auto; overflow-y: hidden; padding: 0.25rem 0; text-align: center; }
.doc-content .katex { font-size: 1.05em; }
.doc-content .katex-display { margin: 0; }

/* Diagrams */
.doc-content .doc-diagram {
  margin: 1.4rem 0;
  padding: 1rem;
  overflow-x: auto;
  text-align: center;
  border: 1px solid rgb(var(--color-outline-variant));
  border-radius: 0.6rem;
  background: rgb(var(--color-surface-container-low));
}
.doc-content .doc-diagram svg { max-width: 100%; height: auto; margin: 0 auto; }
.doc-content .doc-diagram.is-rendered { cursor: zoom-in; }
.doc-content .doc-diagram.is-rendered:focus-visible { outline: 2px solid rgb(var(--color-primary)); outline-offset: 2px; }
.doc-zoom svg { display: block; width: auto; height: auto; min-width: 1000px; max-width: none !important; margin: 0 auto; }
.doc-content .doc-diagram:not(.is-rendered):not(.is-failed) .doc-diagram-source {
  margin: 0;
  max-height: 14rem;
  overflow: auto;
  text-align: left;
  opacity: 0.55;
  font-size: 0.78rem;
}
.doc-content .doc-diagram-error { margin: 0 0 0.6rem; font-size: 0.85rem; color: rgb(var(--color-error)); }

.doc-content .doc-diagram.is-failed { text-align: left; }

/* Search snippets */
.doc-snippet mark {
  padding: 0 0.1rem;
  border-radius: 0.2rem;
  background: rgb(var(--color-primary) / 0.25);
  color: inherit;
}

@media (max-width: 767px) {
  .doc-content h2 { font-size: 1.35rem; margin-top: 2.2rem; }
  .doc-content .doc-anchor,
  .doc-content .doc-copy { display: none; }
  .doc-content .doc-figure { break-inside: avoid; }
}

@media print {
  header.fixed,
  aside.fixed,
  .doc-print-hide { display: none !important; }
  main { margin: 0 !important; height: auto !important; overflow: visible !important; padding: 0 !important; }
  .doc-content { font-size: 10.5pt; color: #000; }
  .doc-content a { color: #000; text-decoration: none; }
  .doc-content h2 { break-after: avoid; }
  .doc-content .doc-table-wrap,
  .doc-content .doc-diagram,
  .doc-content pre.doc-code { break-inside: avoid; }
  .doc-content .doc-anchor { display: none; }
}
</style>
