import "server-only";

import type { ReadinessAssessment } from "@/types";
import {
  SupabaseDomainService,
  type SupabaseServiceDependencies,
} from "./supabase-service";
import {
  NotImplementedServiceError,
  type ReadinessService,
  type ServiceContext,
} from "./types";

export class SupabaseReadinessService
  extends SupabaseDomainService
  implements ReadinessService
{
  constructor(dependencies?: SupabaseServiceDependencies) {
    super(dependencies);
  }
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
