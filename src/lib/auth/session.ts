import "server-only";

import type { User } from "@supabase/supabase-js";
import type { NextResponse } from "next/server";
import {
  apiConfigurationError,
  apiNotFound,
  apiUnauthorized,
} from "@/lib/api/response";
import {
  createSupabaseServerClient,
  type AppSupabaseClient,
} from "@/lib/supabase/server";
import type { ApiErrorResponse } from "@/types";

export interface AuthenticatedContext {
  user: User;
  supabase: AppSupabaseClient;
}

export async function getAuthenticatedUser(): Promise<
  | { status: "authenticated"; user: User; supabase: AppSupabaseClient }
  | { status: "unauthenticated" }
  | { status: "unconfigured" }
> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { status: "unconfigured" };
  }

  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    return { status: "unauthenticated" };
  }

  return { status: "authenticated", user: data.user, supabase };
}

export async function requireAuthenticatedUser(requestId?: string): Promise<
  | { ok: true; user: User; supabase: AppSupabaseClient }
  | { ok: false; response: NextResponse<ApiErrorResponse> }
> {
  const authResult = await getAuthenticatedUser();

  if (authResult.status === "unconfigured") {
    return {
      ok: false,
      response: apiConfigurationError(
        "Supabase Cloud environment variables are not configured.",
        {
          requiredEnvVars: [
            "NEXT_PUBLIC_SUPABASE_URL",
            "NEXT_PUBLIC_SUPABASE_ANON_KEY",
          ],
        },
        requestId,
      ),
    };
  }

  if (authResult.status === "unauthenticated") {
    return {
      ok: false,
      response: apiUnauthorized(
        "Sign in with Supabase Auth before accessing BriefReady APIs.",
        requestId,
      ),
    };
  }

  return {
    ok: true,
    user: authResult.user,
    supabase: authResult.supabase,
  };
}

/**
 * Ownership-checking convention for server handlers and services.
 * Database RLS enforces owner_id = auth.uid(), and application logic double-checks
 * ownerId before mutations or cross-entity operations.
 * Per M1.1 contract design, nonexistent and unowned resources both return 404 NOT_FOUND.
 */
export function assertResourceOwnership(
  resourceOwnerId: string | null | undefined,
  authenticatedUserId: string,
  requestId?: string,
): { ok: true } | { ok: false; response: NextResponse<ApiErrorResponse> } {
  if (!resourceOwnerId || resourceOwnerId !== authenticatedUserId) {
    return {
      ok: false,
      response: apiNotFound("Requested resource was not found.", requestId),
    };
  }

  return { ok: true };
}
