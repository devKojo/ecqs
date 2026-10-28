import { CHART_PRINT_ATTRIBUTE, renderChartsForPrint } from "~/utils/chart-print";

// Shared multi-page html2canvas + jsPDF export used by every report (workspace
// results, comparison, history detail, analysis report), so they all come out the
// same way. What keeps the output consistent and readable:
//
//  - Nothing happens to the visible page. The capture is taken from html2canvas's
//    own cloned copy of the document; in that clone the page is switched to the
//    light theme, scroll boxes are opened up, and controls are removed. (An earlier
//    version flipped the live app to light mode for the duration, which flashed.)
//  - Every report is laid out at the same fixed width, whatever size it happens to
//    be on screen (half-width card, modal, full page), so responsive breakpoints and
//    line wrapping are identical from one PDF to the next.
//  - Charts are re-drawn off-screen with a light palette (utils/chart-print.ts).
//  - Page breaks fall between content blocks (cards, tables, charts) instead of at a
//    fixed height, so nothing is cut in half across two pages.
//  - Pages are JPEG, which keeps multi-page reports a sensible size.
export interface PdfExportOptions {
  el: HTMLElement;
  filename: string;
  title: string;
  subtitleLines?: string[];
}

// Reports are rendered 1024px wide in a 1280px-wide viewport (so the `lg:` layouts apply).
const REPORT_WIDTH = 1024;
const WINDOW_WIDTH = 1280;
const CAPTURE_SCALE = 2;
const JPEG_QUALITY = 0.92;
// A block taller than this share of a page is split at its inner boundaries rather than
// kept whole, so a big card can't be shoved to the next page leaving this one mostly blank.
const SPLIT_BLOCK_RATIO = 0.4;
// A block is only moved to the next page if the current page is at least this full
// already; otherwise it's cut through instead (a little split beats a half-empty page).
const MIN_PAGE_FILL_RATIO = 0.5;
// A block this short, ending within this distance of a page break, is treated as a heading.
const HEADING_MAX_HEIGHT_PX = 56 * CAPTURE_SCALE;
const HEADING_REACH_PX = 48 * CAPTURE_SCALE;
const MAX_BLOCK_DEPTH = 4;

const MARGIN = 36;
const FOOTER_HEIGHT = 24;

interface Block {
  top: number;
  bottom: number;
}

// Styles applied only inside the cloned document.
const PRINT_CSS = `
  *, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }
  [data-pdf-hide] { display: none !important; }
  .overflow-auto, .overflow-y-auto, .overflow-x-auto, [class*="max-h-"] { overflow: visible !important; max-height: none !important; }
  .sticky, .fixed { position: static !important; }
  pre, code { white-space: pre-wrap !important; word-break: break-word !important; }
  html, body { background: #ffffff !important; }
  /* html2canvas lays text out glyph by glyph: tracking and ligatures make it measure wider than the browser did,
     which overlaps or clips words. Neutral spacing keeps every line exactly as wide as it was laid out. */
  *, *::before, *::after { letter-spacing: normal !important; font-variant-ligatures: none !important; font-kerning: none !important; text-rendering: auto !important; }
  .truncate { overflow: visible !important; text-overflow: clip !important; white-space: normal !important; }
  /* Icon fonts rely on ligatures (the word "check_circle" becomes a glyph); without them the raw name is drawn. */
  .material-symbols-outlined { display: none !important; }
  img, canvas, svg { max-width: 100%; }
`;

function forceVisible(node: HTMLElement) {
  node.style.setProperty("overflow", "visible", "important");
  node.style.setProperty("max-height", "none", "important");
  node.style.setProperty("height", "auto", "important");
  node.style.setProperty("position", "static", "important");
  node.style.setProperty("transform", "none", "important");
}

// Pixel size of a PNG data URL, read from its IHDR chunk (width/height are bytes 16-23).
function pngSize(dataUrl: string): { width: number; height: number } | null {
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)/.exec(dataUrl);
  if (!match) return null;
  try {
    const bytes = atob(match[1]!.slice(0, 44));
    const read = (offset: number) => ((bytes.charCodeAt(offset) << 24) | (bytes.charCodeAt(offset + 1) << 16) | (bytes.charCodeAt(offset + 2) << 8) | bytes.charCodeAt(offset + 3)) >>> 0;
    const width = read(16);
    const height = read(20);
    return width > 0 && height > 0 ? { width, height } : null;
  } catch {
    return null;
  }
}

// Runs inside html2canvas's cloned document (never the live page).
function prepareClone(doc: Document, root: HTMLElement, chartImages: (string | null)[], extraCss = "") {
  doc.documentElement.classList.remove("dark");

  const style = doc.createElement("style");
  style.textContent = PRINT_CSS + extraCss;
  doc.head.appendChild(style);

  // Ancestors (modal bodies, scroll panes, fixed overlays) must not clip or constrain the report.
  for (let parent = root.parentElement; parent && parent !== doc.body; parent = parent.parentElement) {
    forceVisible(parent);
    parent.style.setProperty("width", "auto", "important");
    parent.style.setProperty("max-width", "none", "important");
  }

  forceVisible(root);
  root.style.setProperty("width", `${REPORT_WIDTH}px`, "important");
  root.style.setProperty("min-width", "0", "important");
  root.style.setProperty("max-width", "none", "important");
  root.style.setProperty("margin", "0", "important");

  // Swap each live chart canvas for its light-palette render. html2canvas ignores object-fit, so an image
  // squeezed into a differently-shaped box comes out stretched: size it explicitly, keeping its own aspect ratio
  // and fitting it to the chart's box (centered).
  root.querySelectorAll<HTMLElement>(`[${CHART_PRINT_ATTRIBUTE}]`).forEach((container, index) => {
    const src = chartImages[index];
    const canvas = container.querySelector("canvas");
    if (!src || !canvas) return;
    const natural = pngSize(src);
    const box = container.getBoundingClientRect();
    const boxHeight = box.height || 300;
    const boxWidth = box.width || REPORT_WIDTH;
    let width = boxWidth;
    let height = boxHeight;
    if (natural) {
      const ratio = natural.width / natural.height;
      width = Math.min(boxWidth, boxHeight * ratio);
      height = width / ratio;
    }
    const img = doc.createElement("img");
    img.src = src;
    img.style.cssText = `display:block;margin:0 auto;width:${Math.round(width)}px;height:${Math.round(height)}px`;
    canvas.replaceWith(img);
  });
}

// Content blocks as vertical ranges (canvas px, relative to the report's top), measured in
// the clone so they match the layout that gets captured. Starts from the report's
// children (descending through single-child wrappers) and splits any block taller than a
// page into its own children, so a long section can still break at its inner boundaries.
function collectBlocks(root: HTMLElement, pagePx: number, scale = CAPTURE_SCALE): Block[] {
  const rootTop = root.getBoundingClientRect().top;
  const toBlock = (node: Element): Block => {
    const rect = node.getBoundingClientRect();
    return { top: (rect.top - rootTop) * scale, bottom: (rect.bottom - rootTop) * scale };
  };

  let container: Element = root;
  while (container.children.length === 1) container = container.children[0]!;

  const blocks: Block[] = [];
  const visit = (node: Element, depth: number) => {
    const block = toBlock(node);
    const tooTall = block.bottom - block.top > pagePx * SPLIT_BLOCK_RATIO;
    if (tooTall && depth < MAX_BLOCK_DEPTH && node.children.length > 0) {
      Array.from(node.children).forEach((child) => visit(child, depth + 1));
    } else if (block.bottom > block.top) {
      blocks.push(block);
    }
  };
  Array.from(container.children).forEach((child) => visit(child, 0));
  return blocks;
}

// End of the page that starts at `start`: normally start + capacity, pulled up to the top
// of any block that would otherwise be sliced in two.
function pageEnd(start: number, capacity: number, blocks: Block[], scale = CAPTURE_SCALE): number {
  const headingMax = (HEADING_MAX_HEIGHT_PX / CAPTURE_SCALE) * scale;
  const headingReach = (HEADING_REACH_PX / CAPTURE_SCALE) * scale;
  let end = start + capacity;
  for (const block of blocks) {
    const straddles = block.top < end && block.bottom > end;
    if (straddles && block.top - start >= capacity * MIN_PAGE_FILL_RATIO) end = block.top;
  }

  // Keep a heading with what follows it: if the break lands right after a short block
  // (a section title), move the break above that block so the title isn't stranded at
  // the bottom of a page.
  const heading = blocks.find(
    (block) =>
      block.bottom <= end &&
      end - block.bottom <= headingReach &&
      block.bottom - block.top <= headingMax &&
      block.top - start >= capacity * MIN_PAGE_FILL_RATIO
  );
  return heading ? heading.top : end;
}

async function buildAndSavePdf({ el, filename, title, subtitleLines = [] }: PdfExportOptions): Promise<void> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas"), import("jspdf")]);
  await document.fonts?.ready;

  const pdf = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const contentWidth = pageWidth - MARGIN * 2;
  const contentHeight = pageHeight - MARGIN * 2 - FOOTER_HEIGHT;
  const headerHeight = 18 + 20 + subtitleLines.length * 13 + 14;

  // The report is always REPORT_WIDTH css px wide, so the canvas width - and therefore the
  // px -> pt scale and how many canvas px fit a page - is known before capturing.
  const scaleFactor = contentWidth / (REPORT_WIDTH * CAPTURE_SCALE);
  const firstPagePx = (contentHeight - headerHeight) / scaleFactor;
  const nextPagePx = contentHeight / scaleFactor;

  const chartImages = renderChartsForPrint(el);
  let blocks: Block[] = [];

  const canvas = await html2canvas(el, {
    backgroundColor: "#ffffff",
    scale: CAPTURE_SCALE,
    useCORS: true,
    logging: false,
    windowWidth: WINDOW_WIDTH,
    scrollX: 0,
    scrollY: 0,
    onclone: (clonedDoc, clonedRoot) => {
      prepareClone(clonedDoc, clonedRoot, chartImages);
      blocks = collectBlocks(clonedRoot, nextPagePx);
    },
  });

  // Header (page 1): brand, title, subtitle lines, rule.
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(8);
  pdf.setTextColor(79, 70, 229);
  pdf.text("ECQS ENTERPRISE", MARGIN, MARGIN + 6);
  pdf.setFontSize(17);
  pdf.setTextColor(20, 20, 20);
  pdf.text(title, MARGIN, MARGIN + 26);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(9);
  pdf.setTextColor(110, 110, 110);
  subtitleLines.forEach((line, i) => pdf.text(line, MARGIN, MARGIN + 41 + i * 13));
  pdf.setDrawColor(210, 210, 220);
  pdf.line(MARGIN, MARGIN + headerHeight - 6, pageWidth - MARGIN, MARGIN + headerHeight - 6);

  let renderedPx = 0;
  let pageIndex = 0;
  const rawScale = canvas.width / (REPORT_WIDTH * CAPTURE_SCALE); // ~1; guards against a capture that came back at another width
  const pageScale = scaleFactor / rawScale;

  while (renderedPx < canvas.height) {
    const capacity = pageIndex === 0 ? firstPagePx : nextPagePx;
    const end = Math.min(pageEnd(renderedPx, capacity, blocks), canvas.height);
    const sliceHeightPx = Math.max(1, Math.floor(end - renderedPx));

    const slice = document.createElement("canvas");
    slice.width = canvas.width;
    slice.height = sliceHeightPx;
    const ctx = slice.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, slice.width, slice.height);
      ctx.drawImage(canvas, 0, renderedPx, canvas.width, sliceHeightPx, 0, 0, canvas.width, sliceHeightPx);
    }

    const y = pageIndex === 0 ? MARGIN + headerHeight : MARGIN;
    pdf.addImage(slice.toDataURL("image/jpeg", JPEG_QUALITY), "JPEG", MARGIN, y, contentWidth, sliceHeightPx * pageScale);

    renderedPx += sliceHeightPx;
    pageIndex += 1;
    if (renderedPx < canvas.height) pdf.addPage();
  }

  // Footer on every page.
  const totalPages = pdf.getNumberOfPages();
  for (let page = 1; page <= totalPages; page++) {
    pdf.setPage(page);
    pdf.setFontSize(8);
    pdf.setTextColor(140, 140, 150);
    pdf.text(`ECQS Enterprise · ${title}`, MARGIN, pageHeight - 20);
    pdf.text(`Page ${page} of ${totalPages}`, pageWidth - MARGIN, pageHeight - 20, { align: "right" });
  }

  pdf.save(filename);
}

// Never fails silently: a rendering/library error becomes a toast instead of an unhandled rejection
// behind a button that just stops spinning.
export async function exportElementToPdf(options: PdfExportOptions): Promise<void> {
  const toast = useToast();
  try {
    await buildAndSavePdf(options);
    toast.push(`Saved ${options.filename}`, { tone: "success", duration: 3000 });
  } catch (err) {
    console.error("PDF export failed", err);
    toast.push("Couldn't create the PDF. Please try again.", { tone: "error" });
  }
}

export interface SectionsPdfOptions {
  /** Captured one after another and laid out continuously, so a long document never becomes one giant canvas. */
  elements: HTMLElement[];
  filename: string;
  title: string;
  subtitleLines?: string[];
  /** Extra CSS applied inside the captured copy only. */
  extraCss?: string;
  /** Adjusts the captured copy of one element (e.g. swaps dark-theme diagrams for light ones). */
  beforeCapture?: (clonedRoot: HTMLElement, index: number) => void;
  onProgress?: (done: number, total: number) => void;
}

// 1.5 keeps the largest chapter well inside browsers' canvas size limits while staying sharp on paper.
const SECTIONS_SCALE = 1.5;
// A chapter starts on a fresh page unless at least this share of the current page is still free.
const MIN_SPACE_FOR_NEW_SECTION = 0.3;
const SECTION_GAP = 14;

async function buildSectionsPdf({ elements, filename, title, subtitleLines = [], extraCss = "", beforeCapture, onProgress }: SectionsPdfOptions): Promise<void> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas"), import("jspdf")]);
  await document.fonts?.ready;

  const pdf = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const contentWidth = pageWidth - MARGIN * 2;
  const pageBottom = pageHeight - MARGIN - FOOTER_HEIGHT;
  const contentHeight = pageBottom - MARGIN;
  const headerHeight = 18 + 20 + subtitleLines.length * 13 + 14;

  // canvas px -> pt (the report is always REPORT_WIDTH css px wide at SECTIONS_SCALE)
  const pt = contentWidth / (REPORT_WIDTH * SECTIONS_SCALE);

  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(8);
  pdf.setTextColor(79, 70, 229);
  pdf.text("ECQS ENTERPRISE", MARGIN, MARGIN + 6);
  pdf.setFontSize(17);
  pdf.setTextColor(20, 20, 20);
  pdf.text(title, MARGIN, MARGIN + 26);
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(9);
  pdf.setTextColor(110, 110, 110);
  subtitleLines.forEach((line, i) => pdf.text(line, MARGIN, MARGIN + 41 + i * 13));
  pdf.setDrawColor(210, 210, 220);
  pdf.line(MARGIN, MARGIN + headerHeight - 6, pageWidth - MARGIN, MARGIN + headerHeight - 6);

  let cursor = MARGIN + headerHeight; // y (pt) where the next slice goes on the current page

  for (let index = 0; index < elements.length; index++) {
    onProgress?.(index, elements.length);
    const el = elements[index]!;
    let blocks: Block[] = [];

    // Start a new page when too little room is left for this chapter's opening.
    if (pageBottom - cursor < contentHeight * MIN_SPACE_FOR_NEW_SECTION && cursor > MARGIN) {
      pdf.addPage();
      cursor = MARGIN;
    }

    const canvas = await html2canvas(el, {
      backgroundColor: "#ffffff",
      scale: SECTIONS_SCALE,
      useCORS: true,
      logging: false,
      windowWidth: WINDOW_WIDTH,
      scrollX: 0,
      scrollY: 0,
      onclone: (clonedDoc, clonedRoot) => {
        prepareClone(clonedDoc, clonedRoot, [], extraCss);
        beforeCapture?.(clonedRoot, index);
        blocks = collectBlocks(clonedRoot, contentHeight / pt, SECTIONS_SCALE);
      },
    });

    const pt2 = contentWidth / canvas.width; // guards against a capture that came back at another width
    let rendered = 0;
    while (rendered < canvas.height) {
      const capacityPx = (pageBottom - cursor) / pt2;
      const end = Math.min(pageEnd(rendered, capacityPx, blocks, SECTIONS_SCALE), canvas.height);
      const sliceHeightPx = Math.max(1, Math.floor(end - rendered));

      const slice = document.createElement("canvas");
      slice.width = canvas.width;
      slice.height = sliceHeightPx;
      const ctx = slice.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, slice.width, slice.height);
        ctx.drawImage(canvas, 0, rendered, canvas.width, sliceHeightPx, 0, 0, canvas.width, sliceHeightPx);
      }
      pdf.addImage(slice.toDataURL("image/jpeg", JPEG_QUALITY), "JPEG", MARGIN, cursor, contentWidth, sliceHeightPx * pt2);

      rendered += sliceHeightPx;
      cursor += sliceHeightPx * pt2;
      if (rendered < canvas.height) {
        pdf.addPage();
        cursor = MARGIN;
      }
    }
    cursor += SECTION_GAP;
    canvas.width = canvas.height = 0; // release the bitmap before the next chapter
  }
  onProgress?.(elements.length, elements.length);

  const totalPages = pdf.getNumberOfPages();
  for (let page = 1; page <= totalPages; page++) {
    pdf.setPage(page);
    pdf.setFontSize(8);
    pdf.setTextColor(140, 140, 150);
    pdf.text(`ECQS Enterprise · ${title}`, MARGIN, pageHeight - 20);
    pdf.text(`Page ${page} of ${totalPages}`, pageWidth - MARGIN, pageHeight - 20, { align: "right" });
  }

  pdf.save(filename);
}

export async function exportSectionsToPdf(options: SectionsPdfOptions): Promise<boolean> {
  const toast = useToast();
  try {
    await buildSectionsPdf(options);
    toast.push(`Saved ${options.filename}`, { tone: "success", duration: 3000 });
    return true;
  } catch (err) {
    console.error("PDF export failed", err);
    toast.push("Couldn't create the PDF. Please try again.", { tone: "error" });
    return false;
  }
}
