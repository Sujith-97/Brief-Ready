import "server-only";

import type { ReadinessAssessment } from "@/types";
import {
  NotImplementedServiceError,
  type ReadinessService,
  type ServiceContext,
} from "./types";

export class SupabaseReadinessService implements ReadinessService {
  async assessProject(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ReadinessAssessment> {
    void ctx;
    void projectId;
    throw new NotImplementedServiceError(
      "Readiness assessment",
      "readiness",
      "Aggregate live project counts from Supabase and pass to evaluateStarterReadiness().",
    );
  }
}

export const readinessService: ReadinessService =
  new SupabaseReadinessService();
