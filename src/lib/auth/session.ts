import "server-only";

import { cache } from "react";
import type { User } from "@supabase/supabase-js";
import type { NextResponse } from "next/server";
import {
  apiConfigurationError,
  apiForbidden,
  apiUnauthorized,
} from "@/lib/api/response";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { ApiErrorResponse } from "@/types";

export interface AuthenticatedContext {
  user: User;
}

type AuthLookupResult =
  | { status: "authenticated"; user: User }
  | { status: "unauthenticated" }
  | { status: "unconfigured" };

const withRequestCache: <T extends () => Promise<AuthLookupResult>>(
  fn: T,
) => T = typeof cache === "function" ? cache : (fn) => fn;

export const getAuthenticatedUser = withRequestCache(
  async (): Promise<AuthLookupResult> => {
    const supabase = await createSupabaseServerClient();
    if (!supabase) {
      return { status: "unconfigured" };
    }

    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      return { status: "unauthenticated" };
    }

    return { status: "authenticated", user: data.user };
  },
);

export async function requireAuthenticatedUser(): Promise<
  | { ok: true; user: User }
  | { ok: false; response: NextResponse<ApiErrorResponse> }
> {
  const authResult = await getAuthenticatedUser();

  if (authResult.status === "unconfigured") {
    const isProd = process.env.NODE_ENV === "production";
    return {
      ok: false,
      response: apiConfigurationError(
        isProd
          ? "Authentication service is temporarily unavailable."
          : "Supabase Cloud environment variables are not configured.",
        isProd
          ? undefined
          : {
              requiredEnvVars: [
                "NEXT_PUBLIC_SUPABASE_URL",
                "NEXT_PUBLIC_SUPABASE_ANON_KEY",
              ],
            },
      ),
    };
  }

  if (authResult.status === "unauthenticated") {
    return {
      ok: false,
      response: apiUnauthorized(
        "Sign in with Supabase Auth before accessing BriefReady APIs.",
      ),
    };
  }

  return { ok: true, user: authResult.user };
}

/**
 * Ownership-checking convention for server handlers and services.
 * Database RLS enforces owner_id = auth.uid(), and application logic double-checks
 * ownerId before mutations or cross-entity operations.
 */
export function assertResourceOwnership(
  resourceOwnerId: string,
  authenticatedUserId: string,
): { ok: true } | { ok: false; response: NextResponse<ApiErrorResponse> } {
  if (resourceOwnerId !== authenticatedUserId) {
    return {
      ok: false,
      response: apiForbidden(
        "This project resource belongs to a different owner.",
      ),
    };
  }

  return { ok: true };
}
