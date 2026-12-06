import "server-only";

import { NotFoundError } from "@/backend/errors";
import {
  briefRepository,
  clarificationRepository,
  missingInfoRepository,
  projectRepository,
  requirementRepository,
  type BriefRepository,
  type ClarificationRepository,
  type MissingInfoRepository,
  type PaginatedResult,
  type PaginationInput,
  type ProjectRepository,
  type RequirementRepository,
} from "@/backend/repositories";
import { isRequirementDeveloperApproved } from "@/lib/domain-guards";
import { calculateImportancePercentage } from "@/lib/scoring/importance";
import type {
  UpdateBriefMetadataInput,
  UpdateBriefSectionInput,
} from "@/lib/validation";
import type {
  BriefSectionData,
  ClarificationQuestion,
  MissingInformation,
  Project,
  Requirement,
  RequirementBrief,
} from "@/types";
import {
  DomainInvariantError,
  type BriefService,
  type ServiceContext,
} from "./types";

function buildBriefSections(params: {
  project: Project;
  approvedRequirements: Requirement[];
  unclearRequirements: Requirement[];
  rejectedRequirements: Requirement[];
  unresolvedMissingInfo: MissingInformation[];
  outstandingClarifications: ClarificationQuestion[];
  includeUnresolvedBlockers: boolean;
}): BriefSectionData[] {
  const {
    project,
    approvedRequirements,
    unclearRequirements,
    rejectedRequirements,
    unresolvedMissingInfo,
    outstandingClarifications,
    includeUnresolvedBlockers,
  } = params;

  const approvedIds = approvedRequirements.map((r) => r.id);

  const overviewLines = [
    `Project: ${project.name}`,
    project.clientName ? `Client: ${project.clientName}` : null,
    `Project Status: ${project.status}`,
    `Approved Requirements: ${approvedRequirements.length}`,
    `Unclear / Pending Requirements: ${unclearRequirements.length}`,
    `Open Missing Decisions: ${unresolvedMissingInfo.length}`,
    project.summary ? `\nSummary:\n${project.summary}` : null,
  ].filter(Boolean);

  const scopeLines = approvedRequirements.map((req) => {
    const pct = calculateImportancePercentage(req.importance.weightedScore);
    return `- [${req.code}] ${req.title} | Classification: ${req.classification} | Approval: ${req.approvalStatus} | Importance: ${req.importance.weightedScore.toFixed(2)}/10 (${pct}%, ${req.importance.priorityBand})`;
  });

  const detailBlocks = approvedRequirements.map((req) => {
    const pct = calculateImportancePercentage(req.importance.weightedScore);
    const evidenceLines =
      req.evidence.length > 0
        ? req.evidence
            .map(
              (ev) =>
                `  * [${ev.sourceType}] ${ev.sourceLabel}: "${ev.excerpt}"${ev.locationHint ? ` (${ev.locationHint})` : ""}`,
            )
            .join("\n")
        : "  * No source evidence attached.";
    return [
      `### ${req.code}: ${req.title}`,
      `Category: ${req.category} | Classification: ${req.classification} | Approval: ${req.approvalStatus}`,
      `Importance: ${req.importance.weightedScore.toFixed(2)}/10 (${pct}%, band: ${req.importance.priorityBand})`,
      `Factors: scope=${req.importance.factors.scopeImpact}, timeCost=${req.importance.factors.timeCostImpact}, dependency=${req.importance.factors.dependencyImpact}, urgency=${req.importance.factors.urgency}`,
      req.importance.rationale
        ? `Dependency / Importance Rationale: ${req.importance.rationale}`
        : null,
      req.description,
      "Evidence References:",
      evidenceLines,
    ]
      .filter(Boolean)
      .join("\n");
  });

  const constraintReqs = approvedRequirements.filter(
    (r) =>
      r.category === "constraint" ||
      r.category === "non_functional" ||
      r.category === "technical",
  );
  const constraintLines = [
    constraintReqs.length > 0
      ? constraintReqs
          .map(
            (r) =>
              `- [${r.code}] (${r.category}) ${r.title}: ${r.description}`,
          )
          .join("\n")
      : "No technical or non-functional constraints explicitly approved yet.",
    unclearRequirements.length > 0
      ? `\nUnclear Requirements (Excluded from Final Scope Pending Review):\n${unclearRequirements
          .map(
            (r) =>
              `- [${r.code}] ${r.title} (classification: ${r.classification}, approval: ${r.approvalStatus})`,
          )
          .join("\n")}`
      : null,
  ].filter(Boolean);

  const openQuestionLines = includeUnresolvedBlockers
    ? [
        unresolvedMissingInfo.length > 0
          ? `Missing Decisions:\n${unresolvedMissingInfo
              .map(
                (m) =>
                  `- [${m.severity.toUpperCase()}] ${m.title}: ${m.description} (Impact: ${m.impactSummary})`,
              )
              .join("\n")}`
          : "No unresolved missing decisions.",
        outstandingClarifications.length > 0
          ? `\nOutstanding Clarification Questions:\n${outstandingClarifications
              .map(
                (q) =>
                  `- [${q.status}] ${q.question}${q.recipientRole ? ` (For: ${q.recipientRole})` : ""}`,
              )
              .join("\n")}`
          : "\nNo outstanding clarification questions.",
      ]
    : [
        `Unresolved blocker details omitted per brief generation options (${unresolvedMissingInfo.length} open missing decision(s), ${outstandingClarifications.length} outstanding clarification(s) tracked separately).`,
      ];

  const assumptionLines = [
    "Assumptions & Exclusions:",
    "- Only developer-approved requirements are included in committed project scope.",
    `- Rejected requirements excluded from brief: ${rejectedRequirements.length}.`,
    unresolvedMissingInfo.length > 0
      ? `- ${unresolvedMissingInfo.length} unresolved missing decision(s) remain blockers prior to final sign-off.`
      : "- All identified missing decisions have been resolved or dismissed.",
  ];

  return [
    {
      id: crypto.randomUUID(),
      key: "overview",
      title: "Project Overview & Approval State",
      content: overviewLines.join("\n"),
      order: 1,
      sourceRequirementIds: approvedIds,
    },
    {
      id: crypto.randomUUID(),
      key: "scope",
      title: "Approved Scope & Importance Summary",
      content: scopeLines.join("\n"),
      order: 2,
      sourceRequirementIds: approvedIds,
    },
    {
      id: crypto.randomUUID(),
      key: "functional_requirements",
      title: "Approved Requirements, Evidence & Dependencies",
      content: detailBlocks.join("\n\n"),
      order: 3,
      sourceRequirementIds: approvedIds,
    },
    {
      id: crypto.randomUUID(),
      key: "constraints",
      title: "Constraints & Unclear Items",
      content: constraintLines.join("\n"),
      order: 4,
      sourceRequirementIds: constraintReqs.map((r) => r.id),
    },
    {
      id: crypto.randomUUID(),
      key: "open_questions",
      title: "Missing Information & Clarification Questions",
      content: openQuestionLines.join("\n"),
      order: 5,
      sourceRequirementIds: [],
    },
    {
      id: crypto.randomUUID(),
      key: "assumptions",
      title: "Exclusions & Assumptions",
      content: assumptionLines.join("\n"),
      order: 6,
      sourceRequirementIds: [],
    },
  ];
}

export class SupabaseBriefService implements BriefService {
  constructor(
    private readonly briefRepo: BriefRepository = briefRepository,
    private readonly projRepo: ProjectRepository = projectRepository,
    private readonly reqRepo: RequirementRepository = requirementRepository,
    private readonly missingRepo: MissingInfoRepository = missingInfoRepository,
    private readonly clarRepo: ClarificationRepository = clarificationRepository,
  ) {}

  async getLatestBrief(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<RequirementBrief | null> {
    const project = await this.projRepo.getById(
      { userId: ctx.userId },
      projectId,
    );
    if (!project) {
      throw new NotFoundError("Project not found.");
    }
    return this.briefRepo.getLatestByProject({ userId: ctx.userId }, projectId);
  }

  async getBriefByVersion(
    ctx: ServiceContext,
    projectId: string,
    version: number,
  ): Promise<RequirementBrief> {
    const project = await this.projRepo.getById(
      { userId: ctx.userId },
      projectId,
    );
    if (!project) {
      throw new NotFoundError("Project not found.");
    }
    const brief =
      typeof this.briefRepo.getByVersion === "function"
        ? await this.briefRepo.getByVersion(
            { userId: ctx.userId },
            projectId,
            version,
          )
        : null;
    if (!brief) {
      throw new NotFoundError(`Brief version ${version} was not found.`);
    }
    return brief;
  }

  async getBriefById(
    ctx: ServiceContext,
    projectId: string,
    briefId: string,
  ): Promise<RequirementBrief> {
    const project = await this.projRepo.getById(
      { userId: ctx.userId },
      projectId,
    );
    if (!project) {
      throw new NotFoundError("Project not found.");
    }
    const brief = await this.briefRepo.getById({ userId: ctx.userId }, briefId);
    if (!brief || brief.projectId !== projectId) {
      throw new NotFoundError("Requirement brief not found.");
    }
    return brief;
  }

  async listBriefVersions(
    ctx: ServiceContext,
    projectId: string,
    pagination?: PaginationInput,
  ): Promise<PaginatedResult<RequirementBrief>> {
    const project = await this.projRepo.getById(
      { userId: ctx.userId },
      projectId,
    );
    if (!project) {
      throw new NotFoundError("Project not found.");
    }
    return this.briefRepo.listByProject(
      { userId: ctx.userId },
      projectId,
      pagination,
    );
  }

  async generateBrief(
    ctx: ServiceContext,
    projectId: string,
    options?: string | { title?: string; includeUnresolvedBlockers?: boolean },
  ): Promise<RequirementBrief> {
    const normalized =
      typeof options === "string" ? { title: options } : (options ?? {});
    const includeUnresolvedBlockers =
      normalized.includeUnresolvedBlockers ?? true;

    const project = await this.projRepo.getById(
      { userId: ctx.userId },
      projectId,
    );
    if (!project) {
      throw new NotFoundError("Project not found.");
    }

    const [requirements, missingInfo, clarifications] = await Promise.all([
      this.reqRepo.listAllByProject({ userId: ctx.userId }, projectId),
      this.missingRepo.listAllByProject({ userId: ctx.userId }, projectId),
      this.clarRepo.listAllByProject({ userId: ctx.userId }, projectId),
    ]);

    const approvedRequirements = requirements.filter(
      isRequirementDeveloperApproved,
    );
    if (approvedRequirements.length === 0) {
      throw new DomainInvariantError(
        "At least one developer-approved requirement is required to generate a requirement brief.",
      );
    }

    const unclearRequirements = requirements.filter(
      (r) =>
        !isRequirementDeveloperApproved(r) && r.approvalStatus !== "rejected",
    );
    const rejectedRequirements = requirements.filter(
      (r) => r.approvalStatus === "rejected",
    );
    const unresolvedMissingInfo = missingInfo.filter(
      (m) => m.status === "open" || m.status === "clarification_requested",
    );
    const outstandingClarifications = clarifications.filter(
      (q) => q.status !== "accepted" && q.status !== "rejected",
    );

    const sections = buildBriefSections({
      project,
      approvedRequirements,
      unclearRequirements,
      rejectedRequirements,
      unresolvedMissingInfo,
      outstandingClarifications,
      includeUnresolvedBlockers,
    });

    const summary =
      project.summary.trim() ||
      `Generated requirement brief for ${project.name} covering ${approvedRequirements.length} developer-approved requirement(s).`;

    return this.briefRepo.createVersion({ userId: ctx.userId }, projectId, {
      title: normalized.title?.trim() || `${project.name} — Requirement Brief`,
      summary,
      sections,
      approvedRequirementIds: approvedRequirements.map((r) => r.id),
      unresolvedMissingInfoIds: includeUnresolvedBlockers
        ? unresolvedMissingInfo.map((m) => m.id)
        : [],
      status: unresolvedMissingInfo.length === 0 ? "ready_for_review" : "draft",
    });
  }

  async updateSection(
    ctx: ServiceContext,
    input: UpdateBriefSectionInput,
  ): Promise<RequirementBrief> {
    const brief = await this.briefRepo.getById(
      { userId: ctx.userId },
      input.briefId,
    );
    if (!brief) {
      throw new NotFoundError("Requirement brief not found.");
    }
    if (brief.status === "finalized") {
      throw new DomainInvariantError(
        "Finalized briefs cannot be modified directly. Move brief status out of finalized first or generate a new version.",
      );
    }

    const sectionIndex = brief.sections.findIndex(
      (s) => s.id === input.sectionId,
    );
    if (sectionIndex === -1) {
      throw new NotFoundError("Brief section not found.");
    }

    const updatedSections = brief.sections.map((section, idx) =>
      idx === sectionIndex
        ? {
            ...section,
            ...(input.title !== undefined ? { title: input.title } : {}),
            content: input.content,
          }
        : section,
    );

    return this.briefRepo.updateSections(
      { userId: ctx.userId },
      brief.id,
      updatedSections,
    );
  }

  async updateBrief(
    ctx: ServiceContext,
    input: UpdateBriefMetadataInput,
  ): Promise<RequirementBrief> {
    const brief = await this.briefRepo.getById(
      { userId: ctx.userId },
      input.briefId,
    );
    if (!brief) {
      throw new NotFoundError("Requirement brief not found.");
    }

    if (
      brief.status === "finalized" &&
      (input.status === undefined || input.status === "finalized") &&
      (input.title !== undefined || input.summary !== undefined)
    ) {
      throw new DomainInvariantError(
        "Finalized briefs cannot have title or summary edited without reopening status first.",
      );
    }

    if (input.status === "finalized") {
      const [requirements, missingInfo] = await Promise.all([
        this.reqRepo.listAllByProject({ userId: ctx.userId }, brief.projectId),
        this.missingRepo.listAllByProject(
          { userId: ctx.userId },
          brief.projectId,
        ),
      ]);

      const approved = requirements.filter(isRequirementDeveloperApproved);
      if (approved.length === 0) {
        throw new DomainInvariantError(
          "Cannot finalize a brief without developer-approved requirements.",
        );
      }

      const openGaps = missingInfo.filter(
        (m) => m.status === "open" || m.status === "clarification_requested",
      );
      if (openGaps.length > 0) {
        throw new DomainInvariantError(
          `Cannot finalize brief while ${openGaps.length} unresolved missing decision(s) remain.`,
        );
      }

      if (typeof this.clarRepo.countPendingReviewByProject === "function") {
        const pendingReviews = await this.clarRepo.countPendingReviewByProject(
          { userId: ctx.userId },
          brief.projectId,
        );
        if (pendingReviews > 0) {
          throw new DomainInvariantError(
            `Cannot finalize brief while ${pendingReviews} clarification response(s) still await developer review.`,
          );
        }
      }
    }

    return this.briefRepo.updateSections(
      { userId: ctx.userId },
      brief.id,
      brief.sections,
      {
        title: input.title,
        summary: input.summary,
        status: input.status,
      },
    );
  }
}

export const briefService: BriefService = new SupabaseBriefService();
