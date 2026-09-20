// Shared multi-page html2canvas + jsPDF capture, extracted from the
// per-side static analysis report export in workspace/compare.vue so the
// same header/pagination/footer treatment is available for other exportable
// sections (comparison result, history detail pages) without duplicating
// the slicing math at every call site.
export interface PdfExportOptions {
  el: HTMLElement;
  filename: string;
  title: string;
  subtitleLines?: string[];
}

export async function exportElementToPdf({ el, filename, title, subtitleLines = [] }: PdfExportOptions): Promise<void> {
  const previousMaxHeight = el.style.maxHeight;
  const previousOverflow = el.style.overflow;
  el.style.maxHeight = "none";
  el.style.overflow = "visible";

  try {
    const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import("html2canvas"), import("jspdf")]);

    const resolvedBg = getComputedStyle(el).backgroundColor;
    const bg = resolvedBg && resolvedBg !== "rgba(0, 0, 0, 0)" ? resolvedBg : "#ffffff";
    const canvas = await html2canvas(el, { backgroundColor: bg, scale: 2, useCORS: true });

    const pdf = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const margin = 32;
    const contentWidth = pageWidth - margin * 2;
    const contentHeight = pageHeight - margin * 2;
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

    let renderedPx = 0;
    let pageIndex = 0;

    while (renderedPx < canvas.height) {
      const sliceHeightPx = Math.min(pageIndex === 0 ? firstPageCanvasPx : pageCanvasPx, canvas.height - renderedPx);
      const sliceCanvas = document.createElement("canvas");
      sliceCanvas.width = canvas.width;
      sliceCanvas.height = sliceHeightPx;
      const ctx = sliceCanvas.getContext("2d");
      ctx?.drawImage(canvas, 0, renderedPx, canvas.width, sliceHeightPx, 0, 0, canvas.width, sliceHeightPx);

      const sliceData = sliceCanvas.toDataURL("image/png");
      const sliceHeightPt = sliceHeightPx * scaleFactor;
      const y = pageIndex === 0 ? margin + headerHeight : margin;
      pdf.addImage(sliceData, "PNG", margin, y, contentWidth, sliceHeightPt);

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
  }
}
