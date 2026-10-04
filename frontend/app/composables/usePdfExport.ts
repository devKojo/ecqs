// Shared multi-page html2canvas + jsPDF capture used by every exportable
// report (workspace results, comparison, history detail, analysis report) so
// they all get the same header/pagination/footer treatment.
//
// Three things keep the output readable:
//  - it is always rendered with the LIGHT theme (restored afterwards) - the
//    app is dark by default, and chart canvases are captured as pixels, so a
//    dark-mode capture puts pale text on a white page;
//  - page breaks fall between content blocks (cards, tables, charts) instead
//    of at a fixed height, so nothing is cut in half across two pages;
//  - slices are JPEG, which keeps multi-page reports a sensible size.
export interface PdfExportOptions {
  el: HTMLElement;
  filename: string;
  title: string;
  subtitleLines?: string[];
}

const CAPTURE_SCALE = 2;
const JPEG_QUALITY = 0.92;
// Don't start a page with a sliver: a block break closer than this to the
// page start is ignored in favour of splitting the block.
const MIN_PAGE_FILL_PX = 40 * CAPTURE_SCALE;
const MAX_BLOCK_DEPTH = 4;

interface Block {
  top: number;
  bottom: number;
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

// Waits for the theme class change to reach the DOM and for charts to redraw
// in the new colors (their animation is disabled, see CapabilityRadarChart).
async function waitForThemeRepaint(): Promise<void> {
  await nextFrame();
  await nextFrame();
  await new Promise((resolve) => setTimeout(resolve, 200));
}

// Content blocks, as vertical ranges in canvas pixels relative to `el`. Starts
// from the element's children (descending through single-child wrappers) and
// splits any block taller than a page into its own children so a long section
// can still break at its inner boundaries.
function collectBlocks(el: HTMLElement, pagePx: number): Block[] {
  const elTop = el.getBoundingClientRect().top;
  const toBlock = (node: Element): Block => {
    const rect = node.getBoundingClientRect();
    return { top: (rect.top - elTop) * CAPTURE_SCALE, bottom: (rect.bottom - elTop) * CAPTURE_SCALE };
  };

  let container: Element = el;
  while (container.children.length === 1) container = container.children[0]!;

  const blocks: Block[] = [];
  const visit = (node: Element, depth: number) => {
    const block = toBlock(node);
    const tooTall = block.bottom - block.top > pagePx;
    if (tooTall && depth < MAX_BLOCK_DEPTH && node.children.length > 0) {
      Array.from(node.children).forEach((child) => visit(child, depth + 1));
    } else if (block.bottom > block.top) {
      blocks.push(block);
    }
  };
  Array.from(container.children).forEach((child) => visit(child, 0));
  return blocks;
}

// End of the page that starts at `start`: normally start + capacity, pulled
// up to the top of any block that would otherwise be sliced in two.
function pageEnd(start: number, capacity: number, blocks: Block[]): number {
  let end = start + capacity;
  for (const block of blocks) {
    const straddles = block.top < end && block.bottom > end;
    if (straddles && block.top - start >= MIN_PAGE_FILL_PX) end = block.top;
  }
  return end;
}

export async function exportElementToPdf({ el, filename, title, subtitleLines = [] }: PdfExportOptions): Promise<void> {
  const { theme } = useTheme();
  const previousTheme = theme.value;
  const previousMaxHeight = el.style.maxHeight;
  const previousOverflow = el.style.overflow;

  try {
    if (previousTheme !== "light") {
      // Set the shared state directly (not apply()) so the choice isn't saved to localStorage.
      theme.value = "light";
      await waitForThemeRepaint();
    }
    el.style.maxHeight = "none";
    el.style.overflow = "visible";

    const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas"), import("jspdf")]);

    const resolvedBg = getComputedStyle(el).backgroundColor;
    const bg = resolvedBg && resolvedBg !== "rgba(0, 0, 0, 0)" ? resolvedBg : "#ffffff";
    const canvas = await html2canvas(el, { backgroundColor: bg, scale: CAPTURE_SCALE, useCORS: true });

    const pdf = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const margin = 32;
    const footerHeight = 20;
    const contentWidth = pageWidth - margin * 2;
    const contentHeight = pageHeight - margin * 2 - footerHeight;
    const headerHeight = 40 + subtitleLines.length * 13;

    pdf.setFontSize(16);
    pdf.setTextColor(20, 20, 20);
    pdf.text(title, margin, margin + 6);
    pdf.setFontSize(9);
    pdf.setTextColor(110, 110, 110);
    subtitleLines.forEach((line, i) => pdf.text(line, margin, margin + 22 + i * 13));

    const scaleFactor = contentWidth / canvas.width;
    const firstPageCanvasPx = (contentHeight - headerHeight) / scaleFactor;
    const pageCanvasPx = contentHeight / scaleFactor;
    const blocks = collectBlocks(el, pageCanvasPx);

    let renderedPx = 0;
    let pageIndex = 0;

    while (renderedPx < canvas.height) {
      const capacity = pageIndex === 0 ? firstPageCanvasPx : pageCanvasPx;
      const end = Math.min(pageEnd(renderedPx, capacity, blocks), canvas.height);
      const sliceHeightPx = Math.max(1, Math.floor(end - renderedPx));

      const sliceCanvas = document.createElement("canvas");
      sliceCanvas.width = canvas.width;
      sliceCanvas.height = sliceHeightPx;
      const ctx = sliceCanvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = bg;
        ctx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
        ctx.drawImage(canvas, 0, renderedPx, canvas.width, sliceHeightPx, 0, 0, canvas.width, sliceHeightPx);
      }

      const sliceData = sliceCanvas.toDataURL("image/jpeg", JPEG_QUALITY);
      const sliceHeightPt = sliceHeightPx * scaleFactor;
      const y = pageIndex === 0 ? margin + headerHeight : margin;
      pdf.addImage(sliceData, "JPEG", margin, y, contentWidth, sliceHeightPt);

      renderedPx += sliceHeightPx;
      pageIndex += 1;
      if (renderedPx < canvas.height) pdf.addPage();
    }

    const totalPages = pdf.getNumberOfPages();
    for (let p = 1; p <= totalPages; p++) {
      pdf.setPage(p);
      pdf.setFontSize(8);
      pdf.setTextColor(150, 150, 150);
      pdf.text(`ECQS Enterprise · Page ${p} of ${totalPages}`, pageWidth / 2, pageHeight - 16, { align: "center" });
    }

    pdf.save(filename);
  } finally {
    el.style.maxHeight = previousMaxHeight;
    el.style.overflow = previousOverflow;
    theme.value = previousTheme;
  }
}
