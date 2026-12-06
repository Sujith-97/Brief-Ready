import "server-only";

import { getPublicEnv } from "@/lib/env";
import { getServerEnv } from "@/lib/env.server";
import {
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";
import type { Database } from "@/types";

export const EXPECTED_SCHEMA_TABLES = [
  "projects",
  "requirements",
  "requirement_evidence",
  "missing_information",
  "analysis_runs",
  "clarification_questions",
  "clarification_responses",
  "requirement_briefs",
  "checklist_tasks",
  "readiness_assessments",
] as const satisfies ReadonlyArray<keyof Database["public"]["Tables"]>;

export type DatabaseHealthStatus =
  | "not_configured"
  | "reachable"
  | "migration_pending"
  | "permission_denied"
  | "network_error"
  | "database_error";

export interface PublicHealthReport {
  status: "ok";
}

export interface DetailedHealthReport {
  status: "ok" | "degraded";
  env: {
    supabasePublicConfigured: boolean;
    supabaseAdminConfigured: boolean;
    geminiConfigured: boolean;
  };
  database: {
    status: DatabaseHealthStatus;
    checkedTables: number;
    missingTables: string[];
    errorCode?: string;
  };
}

interface PostgrestErrorLike {
  code?: string;
  message?: string;
  details?: string;
  hint?: string;
  status?: number;
}

const MISSING_TABLE_CODES = new Set(["42P01", "PGRST205"]);
const PERMISSION_ERROR_CODES = new Set(["42501", "PGRST301", "PGRST302"]);

function isNetworkFailure(error: unknown): boolean {
  if (!(error instanceof Error)) {
    const maybeRecord = error as PostgrestErrorLike | null;
    const msg = maybeRecord?.message?.toLowerCase() ?? "";
    return (
      !maybeRecord?.code &&
      (msg.includes("fetch failed") ||
        msg.includes("econnrefused") ||
        msg.includes("enotfound") ||
        msg.includes("etimedout") ||
        msg.includes("network"))
    );
  }

  const msg = error.message.toLowerCase();
  return (
    error.name === "AbortError" ||
    msg.includes("fetch failed") ||
    msg.includes("econnrefused") ||
    msg.includes("enotfound") ||
    msg.includes("etimedout") ||
    msg.includes("network")
  );
}

function classifyTableProbeError(error: PostgrestErrorLike): Exclude<
  DatabaseHealthStatus,
  "not_configured" | "reachable"
> {
  const code = error.code?.trim();
  const msg = (error.message ?? "").toLowerCase();

  if (code && MISSING_TABLE_CODES.has(code)) {
    return "migration_pending";
  }

  if (
    (code && PERMISSION_ERROR_CODES.has(code)) ||
    error.status === 401 ||
    error.status === 403 ||
    msg.includes("permission denied") ||
    msg.includes("invalid api key") ||
    msg.includes("jwt")
  ) {
    return "permission_denied";
  }

  if (isNetworkFailure(error)) {
    return "network_error";
  }

  return "database_error";
}

type ExpectedSchemaTable = (typeof EXPECTED_SCHEMA_TABLES)[number];

function createTableProbe(
  adminClient: ReturnType<typeof createSupabaseAdminClient>,
  serverClient: Awaited<ReturnType<typeof createSupabaseServerClient>>,
): ((table: ExpectedSchemaTable) => PromiseLike<{ error: PostgrestErrorLike | null }>) | null {
  if (adminClient) {
    return (table) =>
      adminClient.from(table).select("id", { count: "exact", head: true }).limit(1);
  }
  if (serverClient) {
    return (table) =>
      serverClient.from(table).select("id", { count: "exact", head: true }).limit(1);
  }
  return null;
}

export async function probeDatabaseSchema(): Promise<DetailedHealthReport["database"]> {
  const publicEnv = getPublicEnv();
  if (!publicEnv.isSupabaseConfigured) {
    return {
      status: "not_configured",
      checkedTables: 0,
      missingTables: [],
    };
  }

  const adminClient = createSupabaseAdminClient();
  const serverClient = adminClient ? null : await createSupabaseServerClient();
  const probeTable = createTableProbe(adminClient, serverClient);

  if (!probeTable) {
    return {
      status: "not_configured",
      checkedTables: 0,
      missingTables: [],
    };
  }

  const missingTables: string[] = [];
  let checkedTables = 0;
  let firstErrorKind: Exclude<
    DatabaseHealthStatus,
    "not_configured" | "reachable" | "migration_pending"
  > | null = null;
  let firstErrorCode: string | undefined;

  for (const table of EXPECTED_SCHEMA_TABLES) {
    checkedTables += 1;
    try {
      const { error } = await probeTable(table);

      if (!error) {
        continue;
      }

      const kind = classifyTableProbeError(error);
      if (kind === "migration_pending") {
        missingTables.push(table);
        firstErrorCode = firstErrorCode ?? error.code;
        continue;
      }

      if (!firstErrorKind) {
        firstErrorKind = kind;
        firstErrorCode = error.code || undefined;
      }
      break;
    } catch (thrown) {
      firstErrorKind = isNetworkFailure(thrown) ? "network_error" : "database_error";
      break;
    }
  }

  if (firstErrorKind) {
    return {
      status: firstErrorKind,
      checkedTables,
      missingTables,
      ...(firstErrorCode ? { errorCode: firstErrorCode } : {}),
    };
  }

  if (missingTables.length > 0) {
    return {
      status: "migration_pending",
      checkedTables,
      missingTables,
      ...(firstErrorCode ? { errorCode: firstErrorCode } : {}),
    };
  }

  return {
    status: "reachable",
    checkedTables,
    missingTables: [],
  };
}

export async function getDetailedBackendHealth(): Promise<DetailedHealthReport> {
  const publicEnv = getPublicEnv();
  const serverEnv = getServerEnv();
  const database = await probeDatabaseSchema();

  const allConfigured =
    publicEnv.isSupabaseConfigured &&
    serverEnv.isSupabaseAdminConfigured &&
    serverEnv.isGeminiConfigured;

  return {
    status: allConfigured && database.status === "reachable" ? "ok" : "degraded",
    env: {
      supabasePublicConfigured: publicEnv.isSupabaseConfigured,
      supabaseAdminConfigured: serverEnv.isSupabaseAdminConfigured,
      geminiConfigured: serverEnv.isGeminiConfigured,
    },
    database,
  };
}

export function getMinimalPublicHealth(): PublicHealthReport {
  return { status: "ok" };
}
