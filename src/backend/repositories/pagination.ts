import { AppError } from "@/backend/errors";
import type {
  PaginatedResult,
  PaginationInput,
  PaginationMeta,
} from "./types";

export const DEFAULT_PAGE = 1;
export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 100;

export interface NormalizedPagination {
  page: number;
  limit: number;
  from: number;
  to: number;
}

function normalizePage(rawPage?: number): number {
  return typeof rawPage === "number" && Number.isFinite(rawPage)
    ? Math.max(1, Math.floor(rawPage))
    : DEFAULT_PAGE;
}

function normalizeLimit(rawLimit?: number): number {
  return typeof rawLimit === "number" && Number.isFinite(rawLimit)
    ? Math.min(MAX_LIMIT, Math.max(1, Math.floor(rawLimit)))
    : DEFAULT_LIMIT;
}

function normalizeTotal(rawTotal: number): number {
  return typeof rawTotal === "number" && Number.isFinite(rawTotal)
    ? Math.max(0, Math.floor(rawTotal))
    : 0;
}

export function normalizePagination(
  input?: PaginationInput,
): NormalizedPagination {
  const page = normalizePage(input?.page);
  const limit = normalizeLimit(input?.limit);
  const from = (page - 1) * limit;
  const to = from + limit - 1;

  return { page, limit, from, to };
}

export function requireExactCount(
  count: number | null | undefined,
  resource = "record",
): number {
  if (typeof count !== "number" || !Number.isFinite(count) || count < 0) {
    throw new AppError(
      "INTERNAL_ERROR",
      "A paginated query did not return an exact record count.",
      500,
      {
        details: {
          resource,
          count: count ?? null,
        },
      },
    );
  }

  return Math.floor(count);
}

export function buildPaginationMeta(
  page: number,
  limit: number,
  total: number,
): PaginationMeta {
  const safePage = normalizePage(page);
  const safeLimit = normalizeLimit(limit);
  const safeTotal = normalizeTotal(total);
  const totalPages = safeTotal === 0 ? 0 : Math.ceil(safeTotal / safeLimit);

  return {
    page: safePage,
    limit: safeLimit,
    total: safeTotal,
    totalPages,
    hasMore: safePage < totalPages,
  };
}

export function buildPaginatedResult<T>(
  items: T[],
  page: number,
  limit: number,
  total: number,
): PaginatedResult<T> {
  return {
    items,
    pagination: buildPaginationMeta(page, limit, total),
  };
}
