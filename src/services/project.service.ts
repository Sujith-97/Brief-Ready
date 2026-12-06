import "server-only";

import {
  projectRepository,
  type PaginatedResult,
  type PaginationInput,
  type ProjectListFilters,
  type ProjectRepository,
} from "@/backend/repositories";
import type { CreateProjectInput, UpdateProjectInput } from "@/lib/validation";
import type { Project } from "@/types";
import type { ProjectService, ServiceContext } from "./types";

export class SupabaseProjectService implements ProjectService {
  constructor(private readonly repo: ProjectRepository = projectRepository) {}

  async listProjects(
    ctx: ServiceContext,
    filters?: ProjectListFilters,
    pagination?: PaginationInput,
  ): Promise<Project[]> {
    const page = await this.listProjectsPage(ctx, filters, pagination);
    return page.items;
  }

  async listProjectsPage(
    ctx: ServiceContext,
    filters?: ProjectListFilters,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<Project>> {
    return this.repo.list({ userId: ctx.userId }, filters, pagination);
  }

  async getProjectById(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<Project | null> {
    return this.repo.getById({ userId: ctx.userId }, projectId);
  }

  async createProject(
    ctx: ServiceContext,
    input: CreateProjectInput,
  ): Promise<Project> {
    return this.repo.create({ userId: ctx.userId }, input);
  }

  async updateProject(
    ctx: ServiceContext,
    projectId: string,
    input: UpdateProjectInput,
  ): Promise<Project> {
    return this.repo.update({ userId: ctx.userId }, projectId, input);
  }

  async deleteProject(ctx: ServiceContext, projectId: string): Promise<void> {
    return this.repo.delete({ userId: ctx.userId }, projectId);
  }
}

export const projectService: ProjectService = new SupabaseProjectService();
