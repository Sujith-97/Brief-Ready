import "server-only";

import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { getPublicEnv } from "@/lib/env";
import { getServerEnv } from "@/lib/env.server";
import type { Database } from "@/types";

const DB_CLIENT_KIND_SYMBOL = Symbol.for("briefready.supabase.client_kind");

type SupabaseClientKind = "user_rls" | "admin_service_role";

declare const USER_SCOPED_CLIENT_BRAND: unique symbol;
declare const ADMIN_CLIENT_BRAND: unique symbol;

export type UserScopedSupabaseClient = SupabaseClient<Database> & {
  readonly [USER_SCOPED_CLIENT_BRAND]: true;
};

export type AdminSupabaseClient = SupabaseClient<Database> & {
  readonly [ADMIN_CLIENT_BRAND]: true;
};

function attachClientKind(
  client: SupabaseClient<Database>,
  kind: SupabaseClientKind,
): void {
  Object.defineProperty(client, DB_CLIENT_KIND_SYMBOL, {
    value: kind,
    enumerable: false,
    writable: false,
    configurable: false,
  });
}

export async function createSupabaseServerClient(): Promise<UserScopedSupabaseClient | null> {
  const { supabaseUrl, supabaseAnonKey, isSupabaseConfigured } = getPublicEnv();
  if (!isSupabaseConfigured || !supabaseUrl || !supabaseAnonKey) {
    return null;
  }

  const cookieStore = await cookies();

  const client = createServerClient<Database>(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(
        cookiesToSet: {
          name: string;
          value: string;
          options: CookieOptions;
        }[],
        _headers: Record<string, string>,
      ) {
        // Next.js cookies() cannot set arbitrary HTTP response headers; middleware
        // applies @supabase/ssr cache-prevention headers on session refreshes.
        void _headers;
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // Server Components cannot mutate cookies directly; middleware refreshes sessions.
        }
      },
    },
  });

  attachClientKind(client, "user_rls");
  return client as UserScopedSupabaseClient;
}

/**
 * Server-only admin client using SUPABASE_SERVICE_ROLE_KEY.
 * Bypasses RLS — only use for trusted background operations after verifying permissions.
 */
export function createSupabaseAdminClient(): AdminSupabaseClient | null {
  const { supabaseUrl } = getPublicEnv();
  const { supabaseServiceRoleKey } = getServerEnv();

  if (!supabaseUrl || !supabaseServiceRoleKey) {
    return null;
  }

  const client = createClient<Database>(supabaseUrl, supabaseServiceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });

  attachClientKind(client, "admin_service_role");
  return client as AdminSupabaseClient;
}
