import type { AppSupabaseClient } from "@/lib/supabase/server";
import type {
  AiAnalysisStructuredOutput,
  AiExtractedRequirement,
  AiMissingDecision,
  ChecklistTask,
  ClarificationQuestion,
  ClarificationResponse,
  CreateProjectSourceResult,
  MissingInformation,
  Project,
  ProjectDetailResult,
  ProjectListResult,
  ProjectSource,
  ReadinessAssessment,
  Requirement,
  RequirementBrief,
  SourceType,
} from "@/types";
import type {
  CreateClarificationQuestionInput,
  CreateProjectInput,
  CreateProjectSourceInput,
  CreateChecklistTaskInput,
  ProjectQueryInput,
  RequirementApprovalActionInput,
  ReviewClarificationResponseInput,
  SubmitClarificationResponseInput,
  UpdateBriefSectionInput,
  UpdateChecklistTaskInput,
  UpdateProjectInput,
  UpdateProjectSourceInput,
} from "@/lib/validation";

export class NotImplementedServiceError extends Error {
  readonly moduleName: string;
  readonly todo: string;

  constructor(featureName: string, moduleName: string, todo: string) {
    super(`${featureName} is not yet implemented.`);
    this.name = "NotImplementedServiceError";
    this.moduleName = moduleName;
    this.todo = todo;
  }
}

export class DomainInvariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DomainInvariantError";
  }
}

export interface ServiceContext {
  userId: string;
  supabase: AppSupabaseClient;
  requestId?: string;
}

export interface ProjectService {
  listProjects(ctx: ServiceContext, query?: ProjectQueryInput): Promise<Project[]>;
  listProjectsPaginated(
    ctx: ServiceContext,
    query: ProjectQueryInput,
  ): Promise<ProjectListResult>;
  getProjectById(ctx: ServiceContext, projectId: string): Promise<Project | null>;
  getProjectDetail(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ProjectDetailResult | null>;
  listProjectSources(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ProjectSource[]>;
  createProject(ctx: ServiceContext, input: CreateProjectInput): Promise<Project>;
  updateProject(
    ctx: ServiceContext,
    projectId: string,
    input: UpdateProjectInput,
  ): Promise<Project>;
  createProjectSource(
    ctx: ServiceContext,
    input: CreateProjectSourceInput,
  ): Promise<CreateProjectSourceResult>;
  updateProjectSource(
    ctx: ServiceContext,
    input: UpdateProjectSourceInput,
  ): Promise<ProjectSource>;
}

export interface RequirementService {
  listByProject(ctx: ServiceContext, projectId: string): Promise<Requirement[]>;
  listMissingInfoByProject(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<MissingInformation[]>;
  updateApprovalStatus(
    ctx: ServiceContext,
    input: RequirementApprovalActionInput,
  ): Promise<Requirement>;
}

export interface ClarificationService {
  listByProject(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ClarificationQuestion[]>;
  createQuestion(
    ctx: ServiceContext,
    input: CreateClarificationQuestionInput,
  ): Promise<ClarificationQuestion>;
  submitResponse(
    ctx: ServiceContext,
    input: SubmitClarificationResponseInput,
  ): Promise<ClarificationResponse>;
  reviewResponse(
    ctx: ServiceContext,
    input: ReviewClarificationResponseInput,
  ): Promise<ClarificationResponse>;
}

export interface BriefService {
  getLatestBrief(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<RequirementBrief | null>;
  generateBrief(
    ctx: ServiceContext,
    projectId: string,
    title?: string,
  ): Promise<RequirementBrief>;
  updateSection(
    ctx: ServiceContext,
    input: UpdateBriefSectionInput,
  ): Promise<RequirementBrief>;
}

export interface ChecklistService {
  listByProject(ctx: ServiceContext, projectId: string): Promise<ChecklistTask[]>;
  createTask(
    ctx: ServiceContext,
    input: CreateChecklistTaskInput,
  ): Promise<ChecklistTask>;
  updateTask(
    ctx: ServiceContext,
    input: UpdateChecklistTaskInput,
  ): Promise<ChecklistTask>;
}

export interface ReadinessService {
  assessProject(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ReadinessAssessment>;
}

export interface ExtractionInput {
  projectId: string;
  projectName: string;
  sourceLabel: string;
  sourceType: SourceType;
  sourceText: string;
}

export interface RequirementExtractionService {
  extract(input: ExtractionInput): Promise<AiAnalysisStructuredOutput>;
}

export interface RequirementClassificationService {
  classifyAndScoreFactors(
    projectName: string,
    candidates: AiExtractedRequirement[],
  ): Promise<AiExtractedRequirement[]>;
}

export interface MissingInfoAnalysisService {
  analyzeGaps(
    projectName: string,
    sourceText: string,
    extractedTitles: string[],
  ): Promise<AiMissingDecision[]>;
}
