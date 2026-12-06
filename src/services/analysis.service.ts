import "server-only";

import { NotFoundError } from "@/backend/errors";
import {
  analysisRepository,
  clarificationRepository,
  missingInfoRepository,
  projectRepository,
  requirementRepository,
  type AnalysisRepository,
  type ClarificationRepository,
  type MissingInfoRepository,
  type PaginatedResult,
  type PaginationInput,
  type PersistAnalysisRequirementItem,
  type ProjectRepository,
  type RequirementRepository,
} from "@/backend/repositories";
import { calculateImportanceScore } from "@/lib/scoring/importance";
import type { RunAnalysisRequest } from "@/lib/validation";
import type {
  AiExtractedRequirement,
  AnalysisRunRecord,
  Json,
} from "@/types";
import { requirementExtractionService } from "./ai/extraction.service";
import { analysisVerificationService } from "./ai/verification.service";
import type {
  AnalysisService,
  AnalysisVerificationService,
  RequirementExtractionService,
  RunProjectAnalysisResult,
  ServiceContext,
} from "./types";

function computeNextRequirementNumber(existingCodes: string[]): number {
  let maxNumber = 0;
  for (const code of existingCodes) {
    const match = /^REQ-(\d+)$/i.exec(code.trim());
    if (match?.[1]) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed) && parsed > maxNumber) {
        maxNumber = parsed;
      }
    }
  }
  return maxNumber + 1;
}

function formatRequirementCode(num: number): string {
  return `REQ-${String(num).padStart(3, "0")}`;
}

function buildImportanceRationale(item: AiExtractedRequirement): string | null {
  const parts: string[] = [];
  if (item.factorRationales) {
    for (const [k, v] of Object.entries(item.factorRationales)) {
      if (v) parts.push(`${k}: ${v}`);
    }
  }
  if (item.ambiguityNotes) {
    parts.push(item.ambiguityNotes);
  }
  return parts.length > 0 ? parts.join(" | ").slice(0, 1000) : null;
}

export class SupabaseAnalysisService implements AnalysisService {
  constructor(
    private readonly projRepo: ProjectRepository = projectRepository,
    private readonly reqRepo: RequirementRepository = requirementRepository,
    private readonly missingRepo: MissingInfoRepository = missingInfoRepository,
    private readonly clarRepo: ClarificationRepository = clarificationRepository,
    private readonly analysisRepo: AnalysisRepository = analysisRepository,
    private readonly extractionSvc: RequirementExtractionService = requirementExtractionService,
    private readonly verificationSvc: AnalysisVerificationService = analysisVerificationService,
  ) {}

  async runProjectAnalysis(
    ctx: ServiceContext,
    input: RunAnalysisRequest,
  ): Promise<RunProjectAnalysisResult> {
    const project = await this.projRepo.getById(
      { userId: ctx.userId },
      input.projectId,
    );
    if (!project) {
      throw new NotFoundError("Project not found.");
    }

    const previousStatus = project.status;
    await this.projRepo.update({ userId: ctx.userId }, project.id, {
      status: "analyzing",
      ...(project.rawInputText.trim().length === 0
        ? { rawInputText: input.sourceText }
        : {}),
    });

    try {
      const grounded = await this.extractionSvc.extractGrounded({
        projectId: project.id,
        projectName: project.name,
        sourceLabel: input.sourceLabel,
        sourceType: input.sourceType,
        sourceText: input.sourceText,
      });

      const verification = await this.verificationSvc.verify({
        projectName: project.name,
        sourceText: input.sourceText,
        pass1Analysis: grounded.analysis,
        downgradedRequirementTempKeys: grounded.downgradedRequirementTempKeys,
      });

      const existingRequirements = await this.reqRepo.listAllByProject(
        { userId: ctx.userId },
        project.id,
      );
      let nextSeq = computeNextRequirementNumber(
        existingRequirements.map((r) => r.code),
      );

      const allCandidates: AiExtractedRequirement[] = [
        ...grounded.analysis.confirmedRequirements,
        ...grounded.analysis.unclearRequirements,
      ];

      const requirementsToPersist: PersistAnalysisRequirementItem[] =
        allCandidates.map((item) => {
          const code = formatRequirementCode(nextSeq++);
          const weightedScore = calculateImportanceScore(item.importanceFactors);
          return {
            tempKey: item.tempKey,
            code,
            title: item.title,
            description: item.description,
            category: item.category,
            classification: item.classification,
            approvalStatus: "pending",
            scopeImpact: item.importanceFactors.scopeImpact,
            timeCostImpact: item.importanceFactors.timeCostImpact,
            dependencyImpact: item.importanceFactors.dependencyImpact,
            urgency: item.importanceFactors.urgency,
            weightedImportanceScore: weightedScore,
            importanceRationale: buildImportanceRationale(item),
            evidence: item.evidence.map((ev) => ({
              sourceType: ev.sourceType,
              sourceLabel: ev.sourceLabel,
              excerpt: ev.excerpt,
              locationHint: ev.locationHint,
              confidenceNote: ev.confidenceNote,
            })),
          };
        });

      const nextStatus =
        grounded.analysis.missingDecisions.length > 0 ||
        grounded.analysis.clarificationQuestions.length > 0
          ? "awaiting_clarification"
          : "in_review";

      const persistedBundle = await this.analysisRepo.persistBundle(
        { userId: ctx.userId },
        project.id,
        {
          requirements: requirementsToPersist,
          missingInfo: grounded.analysis.missingDecisions.map((gap) => ({
            tempKey: gap.tempKey,
            title: gap.title,
            description: gap.description,
            impactSummary: gap.impactSummary,
            severity: gap.severity,
            status: "open",
            relatedRequirementTempKeys: gap.relatedRequirementTempKeys,
          })),
          clarifications: grounded.analysis.clarificationQuestions.map((q) => ({
            question: q.question,
            context: q.context,
            recipientRole: q.recipientRole,
            targetMissingDecisionTempKey: q.targetMissingDecisionTempKey,
            targetRequirementTempKey: q.targetRequirementTempKey,
          })),
          projectStatus: nextStatus,
          analysisSummary: grounded.analysis.analysisSummary,
        },
      );

      let analysisRunId: string | null = null;
      if (typeof this.analysisRepo.recordAnalysisRun === "function") {
        const verificationJson = JSON.parse(JSON.stringify(verification)) as Json;
        const groundingJson = JSON.parse(
          JSON.stringify({
            downgradedRequirementTempKeys:
              grounded.downgradedRequirementTempKeys,
            droppedInvalidLinksCount: grounded.droppedInvalidLinksCount,
            ungroundedEvidenceItems: grounded.ungroundedEvidenceItems,
          }),
        ) as Json;

        const runRecord = await this.analysisRepo.recordAnalysisRun(
          { userId: ctx.userId },
          project.id,
          {
            sourceType: input.sourceType,
            sourceLabel: input.sourceLabel,
            sourceText: input.sourceText,
            analysisSummary: grounded.analysis.analysisSummary,
            verificationReport: verificationJson,
            groundingReport: groundingJson,
            createdRequirementIds: persistedBundle.requirementIds,
          },
        );
        analysisRunId = runRecord.id;
      }

      const [requirements, missingInformation, clarificationQuestions] =
        await Promise.all([
          this.reqRepo.listAllByProject({ userId: ctx.userId }, project.id),
          this.missingRepo.listAllByProject({ userId: ctx.userId }, project.id),
          this.clarRepo.listAllByProject({ userId: ctx.userId }, project.id),
        ]);

      return {
        analysisRunId,
        analysis: grounded.analysis,
        verification,
        grounding: {
          downgradedRequirementTempKeys: grounded.downgradedRequirementTempKeys,
          droppedInvalidLinksCount: grounded.droppedInvalidLinksCount,
          ungroundedEvidenceItems: grounded.ungroundedEvidenceItems,
        },
        persisted: {
          requirements,
          missingInformation,
          clarificationQuestions,
        },
      };
    } catch (error) {
      if (previousStatus !== "analyzing") {
        try {
          if (typeof this.projRepo.updateStatusIfMatches === "function") {
            await this.projRepo.updateStatusIfMatches(
              { userId: ctx.userId },
              project.id,
              "analyzing",
              previousStatus,
            );
          } else {
            await this.projRepo.update({ userId: ctx.userId }, project.id, {
              status: previousStatus,
            });
          }
        } catch {
          // Best-effort status rollback; preserve original error
        }
      }
      throw error;
    }
  }
  async listAnalysisRuns(
    ctx: ServiceContext,
    projectId: string,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<AnalysisRunRecord>> {
    const project = await this.projRepo.getById(
      { userId: ctx.userId },
      projectId,
    );
    if (!project) {
      throw new NotFoundError("Project not found.");
    }
    if (typeof this.analysisRepo.listAnalysisRuns !== "function") {
      return {
        items: [],
        pagination: {
          page: pagination?.page ?? 1,
          limit: pagination?.limit ?? 20,
          total: 0,
          totalPages: 0,
          hasMore: false,
        },
      };
    }
    return this.analysisRepo.listAnalysisRuns(
      { userId: ctx.userId },
      projectId,
      pagination,
    );
  }
}

export const analysisService: AnalysisService = new SupabaseAnalysisService();
