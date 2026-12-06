import "server-only";

import type { User } from "@supabase/supabase-js";
import type { NextResponse } from "next/server";
import {
  resolveRequestId,
  validateOrGenerateRequestId,
} from "@/lib/api/handler";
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

export async function getAuthenticatedUser(): Promise<
  | { status: "authenticated"; user: User }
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

  return { status: "authenticated", user: data.user };
}

export async function requireAuthenticatedUser(
  requestOrId?: Request | string,
): Promise<
  | { ok: true; user: User }
  | { ok: false; response: NextResponse<ApiErrorResponse> }
> {
  const requestId =
    typeof requestOrId === "string"
      ? validateOrGenerateRequestId(requestOrId)
      : resolveRequestId(requestOrId);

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
  requestId?: string,
): { ok: true } | { ok: false; response: NextResponse<ApiErrorResponse> } {
  if (resourceOwnerId !== authenticatedUserId) {
    return {
      ok: false,
      response: apiForbidden(
        "This project resource belongs to a different owner.",
        requestId,
      ),
    };
  }

  return { ok: true };
}
