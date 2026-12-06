import type { User } from "@supabase/supabase-js";
import {
  getDetailedBackendHealth,
  getMinimalPublicHealth,
} from "@/backend/config/health";
import { handleRouteError, resolveRequestId } from "@/lib/api/handler";
import { apiSuccess } from "@/lib/api/response";
import { getAuthenticatedUser } from "@/lib/auth/session";

function isAuthenticatedAdmin(user: User): boolean {
  return user.app_metadata?.role === "admin";
}

export async function GET(request: Request) {
  const requestId = resolveRequestId(request);

  try {
    if (process.env.NODE_ENV === "development") {
      const report = await getDetailedBackendHealth();
      return apiSuccess(report, 200, requestId);
    }

    const auth = await getAuthenticatedUser();
    if (auth.status === "authenticated" && isAuthenticatedAdmin(auth.user)) {
      const report = await getDetailedBackendHealth();
      return apiSuccess(report, 200, requestId);
    }

    return apiSuccess(getMinimalPublicHealth(), 200, requestId);
  } catch (error) {
    return handleRouteError(error, requestId);
  }
}
