export const DEFAULT_PAGE_SIZE = 10;
export const ADMIN_PAGE_SIZE = 20;

export function parsePage(value, fallback = 1) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function buildPagination({ page, pageSize, total }) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const currentPage = Math.min(Math.max(1, page), totalPages);

  return {
    page: currentPage,
    pageSize,
    total,
    totalPages,
    hasPrevious: currentPage > 1,
    hasNext: currentPage < totalPages,
  };
}

export function pageQuery(page) {
  return page > 1 ? `?page=${page}` : '';
}

export default { DEFAULT_PAGE_SIZE, ADMIN_PAGE_SIZE, parsePage, buildPagination, pageQuery };
