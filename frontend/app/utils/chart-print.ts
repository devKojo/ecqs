// Charts draw onto a <canvas>, so html2canvas can only copy the pixels that are on
// screen - which, in dark mode, are pale labels meant for a dark background and
// unreadable on a white PDF. A chart component registers a renderer here that draws
// the same chart off-screen with a print (light) palette; the PDF exporter swaps
// that image in for the live canvas inside its private clone of the page, so the
// visible page is never touched.
type PrintRenderer = () => string | null;

const renderers = new WeakMap<HTMLElement, PrintRenderer>();

export const CHART_PRINT_ATTRIBUTE = "data-chart-print";

export function registerChartPrint(container: HTMLElement, render: PrintRenderer) {
  container.setAttribute(CHART_PRINT_ATTRIBUTE, "");
  renderers.set(container, render);
}

export function unregisterChartPrint(container: HTMLElement) {
  renderers.delete(container);
  container.removeAttribute(CHART_PRINT_ATTRIBUTE);
}

// One entry per registered chart under `root`, in document order (null if a chart
// couldn't be rendered, in which case its live canvas is left as-is).
export function renderChartsForPrint(root: HTMLElement): (string | null)[] {
  return Array.from(root.querySelectorAll<HTMLElement>(`[${CHART_PRINT_ATTRIBUTE}]`)).map((container) => {
    try {
      return renderers.get(container)?.() ?? null;
    } catch {
      return null;
    }
  });
}
