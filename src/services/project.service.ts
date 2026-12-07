import "server-only";

import type { CreateProjectInput, UpdateProjectInput } from "@/lib/validation";
import type { Project } from "@/types";
import {
  SupabaseDomainService,
  type SupabaseServiceDependencies,
} from "./supabase-service";
import {
  NotImplementedServiceError,
  type ProjectService,
  type ServiceContext,
} from "./types";

export class SupabaseProjectService
  extends SupabaseDomainService
  implements ProjectService
{
  constructor(dependencies?: SupabaseServiceDependencies) {
    super(dependencies);
  }

  async listProjects(ctx: ServiceContext): Promise<Project[]> {
    void ctx;
    throw new NotImplementedServiceError(
      "Project listing",
      "projects",
      "Query public.projects via Supabase server client scoped to ctx.userId.",
    );
  }

  async getProjectById(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<Project | null> {
    void ctx;
    void projectId;
    throw new NotImplementedServiceError(
      "Project lookup",
      "projects",
      "Fetch project row by id and assert owner_id === ctx.userId.",
    );
  }

  async createProject(
    ctx: ServiceContext,
    input: CreateProjectInput,
  ): Promise<Project> {
    void ctx;
    void input;
    throw new NotImplementedServiceError(
      "Project creation",
      "projects",
      "Insert project row into public.projects with owner_id = ctx.userId.",
    );
  }

  async updateProject(
    ctx: ServiceContext,
    projectId: string,
    input: UpdateProjectInput,
  ): Promise<Project> {
    void ctx;
    void projectId;
    void input;
    throw new NotImplementedServiceError(
      "Project update",
      "projects",
      "Update project row in public.projects after verifying ownership.",
    );
  }
}

export const projectService: ProjectService = new SupabaseProjectService();
