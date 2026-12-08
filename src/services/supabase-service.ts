import "server-only";

import {
  translateDatabaseError,
  type DatabaseErrorLike,
} from "@/lib/api/db-errors";
import {
  AppError,
  ConfigurationAppError,
  NotFoundAppError,
  UnauthorizedAppError,
  sanitizeErrorForLog,
} from "@/lib/api/errors";
import type { AppSupabaseClient } from "@/lib/supabase/server";
import type { ServiceContext } from "./types";

export interface DatabaseQueryResult<T> {
  data: T | null;
  error: DatabaseErrorLike | null;
}

export interface SupabaseServiceDependencies {
  translateError?: (error: unknown) => AppError | null;
}

/**
 * Builds a request-scoped ServiceContext injecting the caller's verified identity,
 * per-request SSR Supabase client, and optional trace requestId.
 */
export function createServiceContext(
  auth: { user: { id: string }; supabase: AppSupabaseClient },
  requestId?: string,
): ServiceContext {
  return {
    userId: auth.user.id,
    supabase: auth.supabase,
    ...(requestId ? { requestId } : {}),
  };
}

/**
 * Verifies and returns the request-scoped authenticated SSR Supabase client
 * from `ServiceContext`. Never creates a global or service-role client.
 */
export function requireServiceSupabaseClient(
  ctx: ServiceContext,
): AppSupabaseClient {
  if (!ctx || typeof ctx.userId !== "string" || !ctx.userId.trim()) {
    throw new UnauthorizedAppError("Authenticated user context is required.");
  }

  if (!ctx.supabase || typeof ctx.supabase !== "object") {
    throw new ConfigurationAppError(
      "Authenticated Supabase client is missing from service context.",
    );
  }

  return ctx.supabase;
}

/**
 * Shared foundation class for Supabase-backed domain services.
 * Centralizes per-request client extraction, ownership assertions, and
 * PostgreSQL/PostgREST error translation without storing per-request state.
 */
export abstract class SupabaseDomainService {
  private readonly translateError: (error: unknown) => AppError | null;

  constructor(dependencies: SupabaseServiceDependencies = {}) {
    this.translateError = dependencies.translateError ?? translateDatabaseError;
  }

  protected getDatabaseClient(ctx: ServiceContext): AppSupabaseClient {
    return requireServiceSupabaseClient(ctx);
  }

  protected getAuthenticatedContext(ctx: ServiceContext): {
    userId: string;
    supabase: AppSupabaseClient;
    requestId?: string;
  } {
    const supabase = this.getDatabaseClient(ctx);
    return {
      userId: ctx.userId,
      supabase,
      ...(ctx.requestId ? { requestId: ctx.requestId } : {}),
    };
  }

  protected assertOwnership(
    resourceOwnerId: string | null | undefined,
    ctx: ServiceContext,
  ): void {
    if (!resourceOwnerId || resourceOwnerId !== ctx.userId) {
      throw new NotFoundAppError("Requested resource was not found.");
    }
  }

  protected handleDatabaseError(
    error: unknown,
    operation: string,
    requestId?: string,
  ): never {
    const translated = this.translateError(error);
    if (translated) {
      if (translated.status < 500) {
        console.error("[BriefReady DB Error]", {
          requestId,
          operation,
          ...sanitizeErrorForLog(error),
          mappedCode: translated.code,
          mappedStatus: translated.status,
        });
      }
      throw translated;
    }

    throw new AppError({
      code: "INTERNAL_ERROR",
      message: `${operation} failed due to an unexpected database error.`,
      status: 500,
      exposeMessage: false,
      exposeDetails: false,
      cause: error,
    });
  }

  protected unwrapSingleResult<T>(
    result: DatabaseQueryResult<T>,
    operation: string,
    requestId?: string,
  ): T {
    if (result.error) {
      this.handleDatabaseError(result.error, operation, requestId);
    }

    if (result.data === null || result.data === undefined) {
      throw new NotFoundAppError("Requested resource was not found.");
    }

    return result.data;
  }

  protected unwrapNullableResult<T>(
    result: DatabaseQueryResult<T>,
    operation: string,
    requestId?: string,
  ): T | null {
    if (result.error) {
      this.handleDatabaseError(result.error, operation, requestId);
    }

    return result.data ?? null;
  }

  protected unwrapListResult<T>(
    result: DatabaseQueryResult<T[]>,
    operation: string,
    requestId?: string,
  ): T[] {
    if (result.error) {
      this.handleDatabaseError(result.error, operation, requestId);
    }

    return result.data ?? [];
  }
}
