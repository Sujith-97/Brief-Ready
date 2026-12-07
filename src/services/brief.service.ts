import "server-only";

import type { UpdateBriefSectionInput } from "@/lib/validation";
import type { RequirementBrief } from "@/types";
import {
  SupabaseDomainService,
  type SupabaseServiceDependencies,
} from "./supabase-service";
import {
  NotImplementedServiceError,
  type BriefService,
  type ServiceContext,
} from "./types";

export class SupabaseBriefService
  extends SupabaseDomainService
  implements BriefService
{
  constructor(dependencies?: SupabaseServiceDependencies) {
    super(dependencies);
  }
  async getLatestBrief(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<RequirementBrief | null> {
    void ctx;
    void projectId;
    throw new NotImplementedServiceError(
      "Requirement brief retrieval",
      "brief",
      "Query latest public.requirement_briefs version for projectId.",
    );
  }

  async generateBrief(
    ctx: ServiceContext,
    projectId: string,
    title?: string,
  ): Promise<RequirementBrief> {
    void ctx;
    void projectId;
    void title;
    throw new NotImplementedServiceError(
      "Requirement brief generation",
      "brief",
      "Assemble brief sections strictly from developer-approved requirements and list unresolved missing info.",
    );
  }

  async updateSection(
    ctx: ServiceContext,
    input: UpdateBriefSectionInput,
  ): Promise<RequirementBrief> {
    void ctx;
    void input;
    throw new NotImplementedServiceError(
      "Brief section update",
      "brief",
      "Validate section ownership and persist edited brief section JSON.",
    );
  }
}

export const briefService: BriefService = new SupabaseBriefService();
