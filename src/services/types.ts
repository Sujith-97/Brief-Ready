import type {
  PaginatedResult,
  PaginationInput,
  ProjectListFilters,
  ReadinessSnapshotRecord,
  RequirementListFilters,
  MissingInfoListFilters,
  ClarificationListFilters,
  ChecklistTaskListFilters,
} from "@/backend/repositories";
import type {
  AiAnalysisStructuredOutput,
  AiExtractedRequirement,
  AiMissingDecision,
  AiVerificationReport,
  AnalysisRunRecord,
  ChecklistTask,
  ClarificationQuestion,
  ClarificationResponse,
  GroundedAnalysisResult,
  MissingInformation,
  Project,
  ReadinessAssessment,
  Requirement,
  RequirementBrief,
  SourceEvidence,
  SourceType,
  VerificationFindingReview,
} from "@/types";
import type {
  AcceptMissedRequirementInput,
  AddRequirementEvidenceActionInput,
  CreateClarificationQuestionInput,
  CreateProjectInput,
  CreateChecklistTaskInput,
  DismissVerificationFindingInput,
  RequirementApprovalActionInput,
  ReviewClarificationResponseInput,
  RunAnalysisRequest,
  SubmitClarificationResponseInput,
  UpdateBriefMetadataInput,
  UpdateBriefSectionInput,
  UpdateChecklistTaskInput,
  UpdateMissingInfoStatusActionInput,
  UpdateProjectInput,
  UpdateRequirementDetailsActionInput,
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
}

export interface ProjectService {
  listProjects(
    ctx: ServiceContext,
    filters?: ProjectListFilters,
    pagination?: PaginationInput,
  ): Promise<Project[]>;
  listProjectsPage(
    ctx: ServiceContext,
    filters?: ProjectListFilters,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<Project>>;
  getProjectById(ctx: ServiceContext, projectId: string): Promise<Project | null>;
  createProject(ctx: ServiceContext, input: CreateProjectInput): Promise<Project>;
  updateProject(
    ctx: ServiceContext,
    projectId: string,
    input: UpdateProjectInput,
  ): Promise<Project>;
  deleteProject(ctx: ServiceContext, projectId: string): Promise<void>;
}

export interface RequirementService {
  listByProject(
    ctx: ServiceContext,
    projectId: string,
    filters?: RequirementListFilters,
    pagination?: PaginationInput,
  ): Promise<Requirement[]>;
  listPageByProject(
    ctx: ServiceContext,
    projectId: string,
    filters?: RequirementListFilters,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<Requirement>>;
  listMissingInfoByProject(
    ctx: ServiceContext,
    projectId: string,
    filters?: MissingInfoListFilters,
    pagination?: PaginationInput,
  ): Promise<MissingInformation[]>;
  listMissingInfoPageByProject(
    ctx: ServiceContext,
    projectId: string,
    filters?: MissingInfoListFilters,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<MissingInformation>>;
  updateApprovalStatus(
    ctx: ServiceContext,
    input: RequirementApprovalActionInput,
  ): Promise<Requirement>;
  updateDetails(
    ctx: ServiceContext,
    input: UpdateRequirementDetailsActionInput,
  ): Promise<Requirement>;
  addEvidence(
    ctx: ServiceContext,
    input: AddRequirementEvidenceActionInput,
  ): Promise<SourceEvidence[]>;
  updateMissingInfoStatus(
    ctx: ServiceContext,
    input: UpdateMissingInfoStatusActionInput,
  ): Promise<MissingInformation>;
}

export interface ClarificationService {
  listByProject(
    ctx: ServiceContext,
    projectId: string,
    filters?: ClarificationListFilters,
    pagination?: PaginationInput,
  ): Promise<ClarificationQuestion[]>;
  listPageByProject(
    ctx: ServiceContext,
    projectId: string,
    filters?: ClarificationListFilters,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<ClarificationQuestion>>;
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
  getBriefByVersion(
    ctx: ServiceContext,
    projectId: string,
    version: number,
  ): Promise<RequirementBrief>;
  getBriefById(
    ctx: ServiceContext,
    projectId: string,
    briefId: string,
  ): Promise<RequirementBrief>;
  listBriefVersions(
    ctx: ServiceContext,
    projectId: string,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<RequirementBrief>>;
  generateBrief(
    ctx: ServiceContext,
    projectId: string,
    options?: string | { title?: string; includeUnresolvedBlockers?: boolean },
  ): Promise<RequirementBrief>;
  updateSection(
    ctx: ServiceContext,
    input: UpdateBriefSectionInput,
  ): Promise<RequirementBrief>;
  updateBrief(
    ctx: ServiceContext,
    input: UpdateBriefMetadataInput,
  ): Promise<RequirementBrief>;
}

export interface ChecklistService {
  listByProject(
    ctx: ServiceContext,
    projectId: string,
    filters?: ChecklistTaskListFilters,
    pagination?: PaginationInput,
  ): Promise<ChecklistTask[]>;
  listPageByProject(
    ctx: ServiceContext,
    projectId: string,
    filters?: ChecklistTaskListFilters,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<ChecklistTask>>;
  createTask(
    ctx: ServiceContext,
    input: CreateChecklistTaskInput,
  ): Promise<ChecklistTask>;
  generateFromApproved(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ChecklistTask[]>;
  updateTask(
    ctx: ServiceContext,
    input: UpdateChecklistTaskInput,
  ): Promise<ChecklistTask>;
  deleteTask(ctx: ServiceContext, taskId: string): Promise<void>;
}

export interface ReadinessService {
  evaluateReadOnly(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ReadinessAssessment>;
  assessProject(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ReadinessAssessment>;
  listHistory(
    ctx: ServiceContext,
    projectId: string,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<ReadinessSnapshotRecord>>;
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
  extractGrounded(input: ExtractionInput): Promise<GroundedAnalysisResult>;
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

export interface VerificationInput {
  projectName: string;
  sourceText: string;
  pass1Analysis: AiAnalysisStructuredOutput;
  downgradedRequirementTempKeys?: string[];
}

export interface AnalysisVerificationService {
  verify(input: VerificationInput): Promise<AiVerificationReport>;
}

export interface RunProjectAnalysisResult {
  analysisRunId?: string | null;
  analysis: AiAnalysisStructuredOutput;
  verification: AiVerificationReport;
  grounding: {
    downgradedRequirementTempKeys: string[];
    droppedInvalidLinksCount: number;
    ungroundedEvidenceItems: Array<{
      requirementTempKey: string;
      excerpt: string;
    }>;
  };
  persisted: {
    requirements: Requirement[];
    missingInformation: MissingInformation[];
    clarificationQuestions: ClarificationQuestion[];
  };
}

export interface AcceptMissedRequirementResult {
  requirement: Requirement;
  review: VerificationFindingReview;
}

export interface AnalysisService {
  runProjectAnalysis(
    ctx: ServiceContext,
    input: RunAnalysisRequest,
  ): Promise<RunProjectAnalysisResult>;
  listAnalysisRuns?(
    ctx: ServiceContext,
    projectId: string,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<AnalysisRunRecord>>;
  acceptMissedRequirement?(
    ctx: ServiceContext,
    input: AcceptMissedRequirementInput,
  ): Promise<AcceptMissedRequirementResult>;
  dismissVerificationFinding?(
    ctx: ServiceContext,
    input: DismissVerificationFindingInput,
  ): Promise<VerificationFindingReview>;
}
