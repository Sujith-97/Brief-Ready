import "server-only";

import { NotFoundError } from "@/backend/errors";
import { mapPostgresError } from "./db-errors";
import type { ServerDatabaseClient } from "./types";

/**
 * Verifies that `projectId` exists and is owned by `userId` under the RLS client.
 */
export async function assertProjectOwned(
  client: ServerDatabaseClient,
  userId: string,
  projectId: string,
): Promise<void> {
  const { data, error } = await client
    .from("projects")
    .select("id")
    .eq("id", projectId)
    .eq("owner_id", userId)
    .maybeSingle();

  if (error) {
    throw mapPostgresError(error, {
      operation: "select_single",
      resource: "project",
      notFoundMessage: "Project not found.",
    });
  }

  if (!data) {
    throw new NotFoundError("Project not found.");
  }
}
