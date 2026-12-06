import type { ServerDatabaseClient } from "@/backend/repositories/types";
import type { AdminSupabaseClient } from "@/lib/supabase/server";

const DB_CLIENT_KIND_SYMBOL = Symbol.for("briefready.supabase.client_kind");

/**
 * Tags an in-memory mock client with the user-scoped RLS marker for Vitest unit tests.
 */
export function asTestUserScopedClient<T extends object>(
  mock: T,
): ServerDatabaseClient {
  Object.defineProperty(mock, DB_CLIENT_KIND_SYMBOL, {
    value: "user_rls",
    enumerable: false,
    writable: false,
    configurable: true,
  });
  return mock as unknown as ServerDatabaseClient;
}

/**
 * Tags an in-memory mock client with the admin service-role marker for negative security tests.
 */
export function asTestAdminClient<T extends object>(
  mock: T,
): AdminSupabaseClient {
  Object.defineProperty(mock, DB_CLIENT_KIND_SYMBOL, {
    value: "admin_service_role",
    enumerable: false,
    writable: false,
    configurable: true,
  });
  return mock as unknown as AdminSupabaseClient;
}
