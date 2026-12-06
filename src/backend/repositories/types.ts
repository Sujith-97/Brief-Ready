import type { UserScopedSupabaseClient } from "@/lib/supabase/server";

/**
 * Authenticated, cookie-backed Supabase server client type.
 * Nominally branded and runtime-tagged so service-role/admin clients cannot
 * be supplied to user-scoped repository operations.
 * Always executes queries under PostgreSQL Row Level Security (RLS).
 */
export type ServerDatabaseClient = UserScopedSupabaseClient;

export interface PaginationInput {
  page?: number;
  limit?: number;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
}

export interface PaginatedResult<T> {
  items: T[];
  pagination: PaginationMeta;
}

export interface RepositoryContext {
  userId: string;
  client?: ServerDatabaseClient;
}

export type DbOperationKind =
  | "select_single"
  | "select_many"
  | "insert"
  | "update"
  | "delete";

export interface DbErrorContext {
  operation: DbOperationKind;
  resource: string;
  conflictMessage?: string;
  notFoundMessage?: string;
  /**
   * Set true only when a foreign-key violation (23503) on insert/update
   * specifically indicates an absent parent resource (404) rather than an
   * invalid/unlinkable reference (422).
   */
  missingReferenceAsNotFound?: boolean;
}

export interface RepositoryReadOptions {
  ctx: RepositoryContext;
}
