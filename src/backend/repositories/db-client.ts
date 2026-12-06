import "server-only";

import { AppError, ConfigurationError } from "@/backend/errors";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { ServerDatabaseClient } from "./types";

const DB_CLIENT_KIND_SYMBOL = Symbol.for("briefready.supabase.client_kind");

function readDbClientKind(client: unknown): unknown {
  if (typeof client !== "object" || client === null) {
    return undefined;
  }
  return Reflect.get(client, DB_CLIENT_KIND_SYMBOL);
}

/**
 * Runtime boundary guard enforcing that only user-scoped, RLS-enforced clients
 * (never service-role/admin or unmarked clients) enter repository operations.
 */
export function assertUserScopedDbClient(
  client: unknown,
): asserts client is ServerDatabaseClient {
  const kind = readDbClientKind(client);
  if (kind === "admin_service_role") {
    throw new AppError(
      "INTERNAL_ERROR",
      "Service-role admin clients cannot be used for user-scoped repository operations.",
      500,
    );
  }
  if (kind !== "user_rls") {
    throw new AppError(
      "INTERNAL_ERROR",
      "Repository operations require a verified user-scoped server database client.",
      500,
    );
  }
}

/**
 * Returns an authenticated, RLS-enforced Supabase server client.
 * Never falls back to the service-role/admin client for user operations.
 */
export async function requireServerDbClient(): Promise<ServerDatabaseClient> {
  const client = await createSupabaseServerClient();
  if (!client) {
    throw new ConfigurationError(
      "Database service is not configured.",
      {
        details: {
          missingEnvVars: [
            "NEXT_PUBLIC_SUPABASE_URL",
            "NEXT_PUBLIC_SUPABASE_ANON_KEY",
          ],
        },
      },
    );
  }

  assertUserScopedDbClient(client);
  return client;
}

/**
 * Resolves the Supabase server client for repository operations.
 *
 * Security boundary:
 * - Normal user-scoped repository operations MUST default to `requireServerDbClient()`,
 *   which creates a cookie-backed, RLS-enforced client.
 * - An explicit `client` argument is strictly for trusted internal reuse (such as a
 *   request-scoped server client) or deterministic unit tests, and is verified at
 *   both compile time (nominal brand) and runtime (non-writable symbol marker).
 * - Service-role/admin clients (`createSupabaseAdminClient()`) MUST NEVER be supplied
 *   for user-scoped operations because they bypass PostgreSQL Row Level Security.
 */
export async function resolveServerDbClient(
  client?: ServerDatabaseClient,
): Promise<ServerDatabaseClient> {
  if (client !== undefined) {
    assertUserScopedDbClient(client);
    return client;
  }
  return requireServerDbClient();
}
