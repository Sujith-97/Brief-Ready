import "server-only";

import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { getPublicEnv } from "@/lib/env";
import { getServerEnv } from "@/lib/env.server";
import type { Database } from "@/types";

export type AppSupabaseClient = SupabaseClient<Database>;

export async function createSupabaseServerClient(): Promise<AppSupabaseClient | null> {
  const { supabaseUrl, supabaseAnonKey, isSupabaseConfigured } = getPublicEnv();
  if (!isSupabaseConfigured || !supabaseUrl || !supabaseAnonKey) {
    return null;
  }

  const cookieStore = await cookies();

  // @supabase/ssr 0.6.x declares 3 type arguments on SupabaseClient whereas
  // @supabase/supabase-js 2.49+ adds SchemaNameOrClientOptions as arg 2.
  // Re-asserting SupabaseClient<Database> restores full Database table/RPC typing.
  return createServerClient<Database>(supabaseUrl, supabaseAnonKey, {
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
      ) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // Server Components cannot mutate cookies directly; middleware refreshes sessions.
        }
      },
    },
  }) as unknown as AppSupabaseClient;
}

/**
 * Server-only admin client using SUPABASE_SERVICE_ROLE_KEY.
 * Bypasses RLS — only use for trusted background operations after verifying permissions.
 */
export function createSupabaseAdminClient() {
  const { supabaseUrl } = getPublicEnv();
  const { supabaseServiceRoleKey } = getServerEnv();

  if (!supabaseUrl || !supabaseServiceRoleKey) {
    return null;
  }

  return createClient<Database>(supabaseUrl, supabaseServiceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}
