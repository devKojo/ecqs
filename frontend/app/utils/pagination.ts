// Pure helpers for numbered pagination, kept out of the component so they can be checked on their own.

export const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 25;

export type PageItem = number | "ellipsis-start" | "ellipsis-end";

export function totalPagesFor(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / Math.max(1, pageSize)));
}

// Clamps a requested page into 1..totalPages (a stale URL like ?page=99 lands on the last page).
export function clampPage(page: number, totalPages: number): number {
  if (!Number.isFinite(page)) return 1;
  return Math.min(Math.max(1, Math.trunc(page)), Math.max(1, totalPages));
}

// 1-based inclusive range of the rows on a page, e.g. page 2 of 25 with 137 rows -> { from: 26, to: 50 }.
export function pageRange(page: number, pageSize: number, total: number): { from: number; to: number } {
  if (total <= 0) return { from: 0, to: 0 };
  const from = (page - 1) * pageSize + 1;
  return { from, to: Math.min(total, page * pageSize) };
}

// Page buttons to show: always the first and last page, the current page with one neighbour on each side,
// and an ellipsis wherever pages are skipped. Short lists are shown in full.
export function buildPageList(page: number, totalPages: number): PageItem[] {
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, i) => i + 1);

  const items: PageItem[] = [1];
  const start = Math.max(2, page - 1);
  const end = Math.min(totalPages - 1, page + 1);

  // An ellipsis must hide at least two pages; a gap of exactly one page just shows that page.
  if (start === 3) items.push(2);
  else if (start > 3) items.push("ellipsis-start");
  for (let p = start; p <= end; p++) items.push(p);
  if (end === totalPages - 2) items.push(totalPages - 1);
  else if (end < totalPages - 2) items.push("ellipsis-end");
  items.push(totalPages);
  return items;
}

// Parses a positive integer from a route query value, falling back when absent or invalid.
export function queryInt(value: unknown, fallback: number): number {
  const raw = Array.isArray(value) ? value[0] : value;
  const n = typeof raw === "string" ? Number.parseInt(raw, 10) : NaN;
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
