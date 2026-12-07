import type {
  AnalyzeRequirementsDependencies,
  AnalyzeRequirementsInput,
  AnalyzeRequirementsResult,
} from "@/lib/ai/analyze-requirements";
import type { AppSupabaseClient } from "@/lib/supabase/server";
import type {
  AiAnalysisStructuredOutput,
  AiExtractedRequirement,
  AiMissingDecision,
  AnalysisRunLifecycleResponseData,
  AnalysisRunResultSummary,
  AnalysisRunSource,
  AnalysisRunSourceSnapshot,
  ChecklistTask,
  BriefStatus,
  ClarificationQuestion,
  ClarificationResponse,
  CompletedAnalysisRunResponseData,
  CreateProjectSourceResult,
  MissingInformation,
  Project,
  ProjectDetailResult,
  ProjectListResult,
  ProjectSource,
  PublicAnalysisRunState,
  ReadinessAssessment,
  ReanalysisMode,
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
  RunAnalysisPayload,
  SubmitClarificationResponseInput,
  UpdateBriefSectionInput,
  UpdateChecklistTaskInput,
  UpdateClarificationQuestionInput,
  UpdateMissingInformationInput,
  UpdateProjectInput,
  UpdateProjectSourceInput,
  UpdateRequirementDetailsInput,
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
  updateDetails(
    ctx: ServiceContext,
    input: UpdateRequirementDetailsInput,
  ): Promise<Requirement>;
}

export interface ReviewClarificationResponseResult {
  response: ClarificationResponse;
  replayed: boolean;
  attachedEvidenceIds: string[];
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
  updateQuestion(
    ctx: ServiceContext,
    input: UpdateClarificationQuestionInput,
  ): Promise<ClarificationQuestion>;
  updateMissingInformation(
    ctx: ServiceContext,
    input: UpdateMissingInformationInput,
  ): Promise<MissingInformation>;
  submitResponse(
    ctx: ServiceContext,
    input: SubmitClarificationResponseInput,
  ): Promise<ClarificationResponse>;
  reviewResponse(
    ctx: ServiceContext,
    input: ReviewClarificationResponseInput,
  ): Promise<ReviewClarificationResponseResult>;
}

export interface GenerateBriefOptions {
  projectId: string;
  title?: string;
  includeUnresolvedBlockers?: boolean;
  confirmRegenerate?: boolean;
}

export interface BriefVersionInfo {
  id: string;
  version: number;
  status: BriefStatus;
  generatedAt: string;
  updatedAt: string;
}

export interface BriefFreshnessInfo {
  hasUpdatesSinceGenerated: boolean;
  newlyApprovedCount: number;
  removedFromApprovedCount: number;
  acceptedClarificationsAfterBriefCount: number;
  unresolvedMissingInfoChanged: boolean;
}

export interface BriefSummaryResult {
  brief: RequirementBrief | null;
  versionCount: number;
  versions: BriefVersionInfo[];
  freshness: BriefFreshnessInfo | null;
}

export interface BriefService {
  getLatestBrief(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<RequirementBrief | null>;
  getLatestBriefSummary(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<BriefSummaryResult>;
  generateBrief(
    ctx: ServiceContext,
    input: GenerateBriefOptions,
  ): Promise<RequirementBrief>;
  updateSection(
    ctx: ServiceContext,
    input: UpdateBriefSectionInput,
  ): Promise<RequirementBrief>;
}

export interface ChecklistGenerationResult {
  eligibleApprovedCount: number;
  createdCount: number;
  skippedExistingCount: number;
  createdTaskIds: string[];
  tasks: ChecklistTask[];
}

export interface ChecklistService {
  listByProject(ctx: ServiceContext, projectId: string): Promise<ChecklistTask[]>;
  createTask(
    ctx: ServiceContext,
    input: CreateChecklistTaskInput,
  ): Promise<ChecklistTask>;
  generateFromApproved(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ChecklistGenerationResult>;
  updateTask(
    ctx: ServiceContext,
    input: UpdateChecklistTaskInput,
  ): Promise<ChecklistTask>;
  deleteTask(
    ctx: ServiceContext,
    taskId: string,
  ): Promise<{ deletedTaskId: string; projectId: string }>;
}

export interface ClaimAnalysisRunInput {
  idempotencyKey: string;
  payload: RunAnalysisPayload;
  modelName?: string;
  promptVersions?: Record<string, string>;
  leaseSeconds?: number;
  hardExecutionLimitMs?: number;
  renewThresholdMs?: number;
  nowMs?: number;
}

export interface ClaimedAnalysisRunHandle {
  runId: string;
  projectId: string;
  status: "running";
  reanalysisMode: ReanalysisMode;
  attemptNumber: number;
  claimToken: string;
  leaseExpiresAt: string;
  projectName: string;
  projectSummary: string;
  sources: AnalysisRunSource[];
  startedAtMs: number;
  hardExecutionLimitMs: number;
  renewThresholdMs: number;
}

export type ClaimAnalysisRunResult =
  | {
      outcome: "claimed";
      replayed: false;
      run: ClaimedAnalysisRunHandle;
    }
  | {
      outcome: "already_running";
      replayed: true;
      run: PublicAnalysisRunState;
    }
  | {
      outcome: "completed";
      replayed: true;
      run: PublicAnalysisRunState;
    };

export interface AnalysisLeaseTarget {
  runId: string;
  claimToken: string;
  attemptNumber: number;
}

export interface RenewAnalysisLeaseOptions {
  extendSeconds?: number;
}

export interface EnsureLeaseOptions {
  extendSeconds?: number;
  forceRenew?: boolean;
  nowMs?: number | (() => number);
}

export interface CompleteAnalysisRunInput {
  runId: string;
  claimToken: string;
  attemptNumber: number;
  analysisSummary: string;
  requirements?: unknown[];
  missingDecisions?: unknown[];
  clarificationQuestions?: unknown[];
  nowMs?: number;
  leaseExpiresAt?: string;
  startedAtMs?: number;
  hardExecutionLimitMs?: number;
}

export interface CompleteAnalysisRunResult {
  analysisRun: {
    id: string;
    projectId: string;
    status: "completed";
    attemptNumber: number;
    reanalysisMode: ReanalysisMode;
    analysisSummary: string;
    resultSummary: NonNullable<PublicAnalysisRunState["resultSummary"]>;
    completedAt: string;
  };
  persisted: {
    requirementIds: string[];
    missingInfoIds: string[];
    clarificationQuestionIds: string[];
    supersededRequirementIds: string[];
  };
  tempKeyMap: {
    requirements: Record<string, string>;
    missingDecisions: Record<string, string>;
  };
}

export interface FailAnalysisRunInput {
  runId: string;
  claimToken: string;
  attemptNumber: number;
  errorCode: string;
  errorMessage: string;
}

export interface FailAnalysisRunResult {
  runId: string;
  markedFailed: boolean;
}

export interface AnalysisRunService {
  claimRun(
    ctx: ServiceContext,
    input: ClaimAnalysisRunInput,
  ): Promise<ClaimAnalysisRunResult>;
  renewLease(
    ctx: ServiceContext,
    target: AnalysisLeaseTarget,
    options?: RenewAnalysisLeaseOptions,
  ): Promise<string>;
  ensureLeaseActiveAndRenewIfNeeded(
    ctx: ServiceContext,
    handle: ClaimedAnalysisRunHandle,
    options?: EnsureLeaseOptions,
  ): Promise<ClaimedAnalysisRunHandle>;
  createProcessingHeartbeat(
    ctx: ServiceContext,
    handle: ClaimedAnalysisRunHandle,
    options?: Omit<EnsureLeaseOptions, "forceRenew">,
  ): () => Promise<ClaimedAnalysisRunHandle>;
  completeRun(
    ctx: ServiceContext,
    input: CompleteAnalysisRunInput,
  ): Promise<CompleteAnalysisRunResult>;
  failRun(
    ctx: ServiceContext,
    input: FailAnalysisRunInput,
  ): Promise<FailAnalysisRunResult>;
  loadClaimedRunSourceSnapshots(
    ctx: ServiceContext,
    handle: Pick<ClaimedAnalysisRunHandle, "runId" | "projectId" | "sources">,
  ): Promise<AnalysisRunSourceSnapshot[]>;
  hydrateCompletedRunResult(
    ctx: ServiceContext,
    run: Pick<
      PublicAnalysisRunState,
      | "runId"
      | "projectId"
      | "reanalysisMode"
      | "attemptNumber"
      | "projectName"
      | "projectSummary"
      | "sources"
    > & {
      analysisSummary?: string | null;
      resultSummary?: AnalysisRunResultSummary | null;
      completedAt?: string | null;
      modelName?: string;
      promptVersions?: Record<string, string>;
      supersededRequirementIds?: string[];
    },
    options?: { replayed?: boolean },
  ): Promise<CompletedAnalysisRunResponseData>;
  toPublicRunResponse(
    result: ClaimAnalysisRunResult,
  ): AnalysisRunLifecycleResponseData;
}

export interface RunAnalysisExecutionInput {
  idempotencyKey: string;
  payload: RunAnalysisPayload;
  modelName?: string;
  promptVersions?: Record<string, string>;
  leaseSeconds?: number;
  extendSeconds?: number;
  hardExecutionLimitMs?: number;
  renewThresholdMs?: number;
  heartbeatIntervalMs?: number;
  maxConsecutiveRenewalFailures?: number;
  nowMs?: () => number;
}

export type RunAnalysisExecutionResult =
  | {
      status: 200;
      replayed: true;
      data: {
        outcome: "already_running";
        run: PublicAnalysisRunState;
      };
    }
  | {
      status: 200;
      replayed: boolean;
      data: CompletedAnalysisRunResponseData;
    };

export interface AnalysisOrchestrationService {
  executeAnalysis(
    ctx: ServiceContext,
    input: RunAnalysisExecutionInput,
  ): Promise<RunAnalysisExecutionResult>;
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
  analyze(
    input: AnalyzeRequirementsInput,
    dependencies?: AnalyzeRequirementsDependencies,
  ): Promise<AnalyzeRequirementsResult>;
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
