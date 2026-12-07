import "server-only";

import {
  AppError,
  ConflictAppError,
  NotFoundAppError,
  UnprocessableAppError,
} from "@/lib/api/errors";
import {
  briefSectionSchema,
  generateBriefInputSchema,
  updateBriefSectionInputSchema,
  uuidSchema,
  type UpdateBriefSectionInput,
} from "@/lib/validation";
import type { Database } from "@/types/database";
import type {
  BriefSectionData,
  ClarificationQuestion,
  ClarificationResponse,
  MissingInformation,
  Project,
  Requirement,
  RequirementBrief,
} from "@/types";
import { clarificationService } from "./clarification.service";
import { requirementService } from "./requirement.service";
import {
  SupabaseDomainService,
  type SupabaseServiceDependencies,
} from "./supabase-service";
import {
  type BriefFreshnessInfo,
  type BriefService,
  type BriefSummaryResult,
  type BriefVersionInfo,
  type GenerateBriefOptions,
  type ServiceContext,
} from "./types";

type ProjectBriefRow = Pick<
  Database["public"]["Tables"]["projects"]["Row"],
  "id" | "owner_id" | "name" | "client_name" | "summary" | "status"
>;
type RequirementBriefRow =
  Database["public"]["Tables"]["requirement_briefs"]["Row"];
type RequirementStatusRow = Pick<
  Database["public"]["Tables"]["requirements"]["Row"],
  "id" | "owner_id" | "approval_status"
>;
type MissingInfoStatusRow = Pick<
  Database["public"]["Tables"]["missing_information"]["Row"],
  "id" | "owner_id" | "status"
>;
type ClarificationResponseStatusRow = Pick<
  Database["public"]["Tables"]["clarification_responses"]["Row"],
  "id" | "owner_id" | "review_status" | "reviewed_at"
>;

const BRIEF_COLUMNS =
  "id, project_id, owner_id, version, status, title, summary, sections, approved_requirement_ids, unresolved_missing_info_ids, generated_at, updated_at" as const;

export interface BuildDeterministicBriefDraftInput {
  project: Pick<Project, "id" | "name" | "clientName" | "summary" | "status">;
  requirements: readonly Requirement[];
  clarifications: readonly ClarificationQuestion[];
  missingInformation: readonly MissingInformation[];
  title?: string;
  generateSectionId?: () => string;
}

export interface DeterministicBriefDraft {
  title: string;
  summary: string;
  sections: BriefSectionData[];
  approvedRequirementIds: string[];
  unresolvedMissingInfoIds: string[];
}

function dedupeById<T extends { id: string }>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  const result: T[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    result.push(item);
  }
  return result;
}

function formatProvenanceSummary(requirement: Requirement): string {
  const parts: string[] = [];
  const sourceLabels = Array.from(
    new Set(
      requirement.evidence
        .filter((ev) => ev.sourceType !== "clarification")
        .map((ev) =>
          ev.locationHint
            ? `${ev.sourceLabel} (${ev.locationHint})`
            : ev.sourceLabel,
        ),
    ),
  );
  if (sourceLabels.length > 0) {
    parts.push(`Sources: ${sourceLabels.join(", ")}`);
  }

  const clarificationRefs = Array.from(
    new Set(
      requirement.evidence
        .filter((ev) => ev.sourceType === "clarification")
        .map((ev) =>
          ev.clarificationResponseId
            ? `${ev.sourceLabel} [resp:${ev.clarificationResponseId.slice(0, 8)}]`
            : ev.sourceLabel,
        ),
    ),
  );
  if (clarificationRefs.length > 0) {
    parts.push(`Clarification evidence: ${clarificationRefs.join(", ")}`);
  }

  if (parts.length === 0) {
    return "Sources: Persisted developer-approved record";
  }

  return parts.join(" | ");
}

function formatApprovedRequirementDetail(requirement: Requirement): string {
  const scoreText = requirement.importance.weightedScore.toFixed(1);
  const lines = [
    `- [${requirement.code}] ${requirement.title} (${requirement.importance.priorityBand} priority, score ${scoreText}/10)`,
    `  Requirement ID: ${requirement.id}`,
    `  Specification: ${requirement.description}`,
    `  Traceability: ${formatProvenanceSummary(requirement)}`,
  ];

  if (requirement.reviewerNotes?.trim()) {
    lines.push(`  Developer Note: ${requirement.reviewerNotes.trim()}`);
  }

  return lines.join("\n");
}

function isExplicitExclusionText(text: string): boolean {
  return /\b(out of scope|exclud(?:e|ed|ing|es)|not in scope|explicitly omitted)\b/i.test(
    text,
  );
}

/**
 * Deterministically assembles a structured 11-topic project brief from persisted
 * project metadata, strictly developer-approved requirements, developer-accepted
 * clarification responses, and unresolved missing decisions. Never invokes AI and
 * never promotes pending, rejected, or superseded items into approved scope.
 */
export function buildDeterministicBriefDraft(
  input: BuildDeterministicBriefDraftInput,
): DeterministicBriefDraft {
  const createId = input.generateSectionId ?? (() => crypto.randomUUID());

  const approvedRequirements = dedupeById(
    input.requirements.filter((req) => req.approvalStatus === "approved"),
  ).sort((a, b) => {
    const byCode = a.code.localeCompare(b.code);
    return byCode !== 0 ? byCode : a.createdAt.localeCompare(b.createdAt);
  });
  const approvedIdSet = new Set(approvedRequirements.map((req) => req.id));
  const approvedById = new Map(
    approvedRequirements.map((req) => [req.id, req]),
  );

  const nonApprovedActiveCount = input.requirements.filter(
    (req) =>
      req.approvalStatus === "pending" || req.approvalStatus === "needs_revision",
  ).length;

  const acceptedClarifications: Array<{
    question: ClarificationQuestion;
    response: ClarificationResponse;
    linkedApprovedRequirements: Requirement[];
  }> = [];
  const seenResponseIds = new Set<string>();
  let pendingResponseCount = 0;

  for (const question of dedupeById(input.clarifications)) {
    for (const response of question.responses) {
      if (response.reviewStatus === "pending_review") {
        pendingResponseCount += 1;
        continue;
      }

      if (response.reviewStatus !== "approved" || seenResponseIds.has(response.id)) {
        continue;
      }

      seenResponseIds.add(response.id);
      const linkedApprovedRequirements = Array.from(
        new Set(response.evidenceTargetRequirementIds ?? []),
      )
        .map((id) => approvedById.get(id))
        .filter((req): req is Requirement => Boolean(req));

      acceptedClarifications.push({
        question,
        response,
        linkedApprovedRequirements,
      });
    }
  }

  const unresolvedMissingInfo = dedupeById(
    input.missingInformation.filter(
      (item) =>
        item.status === "open" || item.status === "clarification_requested",
    ),
  );

  const openQuestions = dedupeById(
    input.clarifications.filter(
      (question) =>
        question.status === "draft" ||
        question.status === "sent" ||
        question.status === "answered_pending_review",
    ),
  );

  const functionalReqs = approvedRequirements.filter(
    (req) => req.category === "functional" || req.category === "ux",
  );
  const nonFunctionalReqs = approvedRequirements.filter(
    (req) => req.category === "non_functional" || req.category === "technical",
  );
  const constraintReqs = approvedRequirements.filter(
    (req) => req.category === "constraint",
  );

  const overviewLines = [
    `Project Title: ${input.project.name}`,
    `Client: ${input.project.clientName?.trim() || "Not specified"}`,
    `Project Status: ${input.project.status}`,
    "",
    input.project.summary.trim() ||
      "Project overview summary has not been provided yet.",
    "",
    `Approved Scope Snapshot: ${approvedRequirements.length} developer-approved requirement(s), ${acceptedClarifications.length} accepted clarification(s), ${unresolvedMissingInfo.length} unresolved decision(s).`,
  ];

  const keyObjectiveReqs = approvedRequirements.filter(
    (req) =>
      req.importance.priorityBand === "critical" ||
      req.importance.priorityBand === "high",
  );
  const objectiveLines: string[] = [];
  if (input.project.summary.trim()) {
    objectiveLines.push(
      `Primary Project Summary: ${input.project.summary.trim()}`,
    );
  }
  if (keyObjectiveReqs.length > 0) {
    if (objectiveLines.length > 0) objectiveLines.push("");
    objectiveLines.push("High-Priority Approved Scope Objectives:");
    for (const req of keyObjectiveReqs) {
      objectiveLines.push(`- [${req.code}] ${req.title}`);
    }
  }
  const objectivesContent =
    objectiveLines.length > 0
      ? objectiveLines.join("\n")
      : "No explicit project objectives have been documented beyond approved scope records. Edit this section to capture stakeholder objectives.";

  const functionalContent =
    functionalReqs.length > 0
      ? functionalReqs.map(formatApprovedRequirementDetail).join("\n\n")
      : "No functional or UX requirements have been developer-approved yet.";

  const nonFunctionalContent =
    nonFunctionalReqs.length > 0
      ? nonFunctionalReqs.map(formatApprovedRequirementDetail).join("\n\n")
      : "No non-functional or technical requirements have been developer-approved yet.";

  const scopeInclusionsLines = approvedRequirements.map(
    (req) =>
      `- [${req.code}] ${req.title} (${req.category.replaceAll("_", " ")} | ${req.importance.priorityBand} priority)`,
  );
  if (nonApprovedActiveCount > 0) {
    scopeInclusionsLines.push(
      "",
      `Note: ${nonApprovedActiveCount} unapproved requirement(s) remain outside confirmed scope until developer approval.`,
    );
  }

  const documentedExclusions: Array<{ text: string; reqId?: string }> = [];
  for (const req of constraintReqs) {
    if (
      isExplicitExclusionText(req.title) ||
      isExplicitExclusionText(req.description)
    ) {
      documentedExclusions.push({
        text: `- [${req.code}] ${req.title}: ${req.description}`,
        reqId: req.id,
      });
    }
  }
  for (const entry of acceptedClarifications) {
    if (isExplicitExclusionText(entry.response.responseText)) {
      documentedExclusions.push({
        text: `- [Clarification ${entry.response.id.slice(0, 8)}] ${entry.response.responseText.trim()}`,
      });
    }
  }
  const scopeExclusionsContent =
    documentedExclusions.length > 0
      ? documentedExclusions.map((item) => item.text).join("\n")
      : "No explicit scope exclusions have been documented in approved scope records or accepted clarifications. Any rejected or superseded requirements are automatically excluded from approved scope. Edit this section if explicit exclusions apply.";

  const acceptedClarificationsContent =
    acceptedClarifications.length > 0
      ? acceptedClarifications
          .map(({ question, response, linkedApprovedRequirements }) => {
            const responder =
              response.responderName?.trim() || "Stakeholder response";
            const lines = [
              `- Question (${question.id}): ${question.question}`,
              `  Accepted Answer (${response.id}, ${responder}): ${response.responseText.trim()}`,
            ];
            if (response.reviewNotes?.trim()) {
              lines.push(
                `  Developer Review Notes: ${response.reviewNotes.trim()}`,
              );
            }
            if (linkedApprovedRequirements.length > 0) {
              lines.push(
                `  Linked Approved Requirements: ${linkedApprovedRequirements
                  .map((r) => `${r.code} (${r.id})`)
                  .join(", ")}`,
              );
            }
            return lines.join("\n");
          })
          .join("\n\n")
      : "No stakeholder clarification responses have been accepted after developer review.";
  const clarificationLinkedApprovedIds = Array.from(
    new Set(
      acceptedClarifications.flatMap((entry) =>
        entry.linkedApprovedRequirements.map((r) => r.id),
      ),
    ),
  );

  const unresolvedLines: string[] = [];
  if (
    unresolvedMissingInfo.length === 0 &&
    openQuestions.length === 0 &&
    pendingResponseCount === 0
  ) {
    unresolvedLines.push(
      "All identified missing decisions and clarification threads are currently resolved.",
    );
  } else {
    unresolvedLines.push(
      "UNRESOLVED ITEMS NOTICE: The items below are unresolved or unreviewed and must NOT be treated as confirmed project scope.",
    );
    if (unresolvedMissingInfo.length > 0) {
      unresolvedLines.push("", "Unresolved Missing Decisions:");
      for (const gap of unresolvedMissingInfo) {
        unresolvedLines.push(
          `- [${gap.severity.toUpperCase()} | ${gap.status}] ${gap.title} (ID: ${gap.id})`,
          `  Detail: ${gap.description}`,
          `  Impact: ${gap.impactSummary}`,
        );
      }
    }
    if (openQuestions.length > 0) {
      unresolvedLines.push("", "Open Clarification Questions:");
      for (const question of openQuestions) {
        unresolvedLines.push(
          `- [${question.status}] ${question.question} (Question ID: ${question.id})`,
        );
      }
    }
    if (pendingResponseCount > 0) {
      unresolvedLines.push(
        "",
        `Pending Developer Review: ${pendingResponseCount} recorded client response(s) are still in pending_review and excluded from approved scope.`,
      );
    }
    if (nonApprovedActiveCount > 0) {
      unresolvedLines.push(
        `Pending Requirement Review: ${nonApprovedActiveCount} active requirement(s) are not yet developer-approved and remain excluded.`,
      );
    }
  }

  const assumptionEntries: Array<{ text: string; reqId?: string }> = [];
  for (const req of approvedRequirements) {
    if (req.ambiguityNotes?.trim()) {
      assumptionEntries.push({
        text: `- [${req.code}] Documented scope note: ${req.ambiguityNotes.trim()}`,
        reqId: req.id,
      });
    }
  }
  const assumptionsContent =
    assumptionEntries.length > 0
      ? assumptionEntries.map((entry) => entry.text).join("\n")
      : "No verified project assumptions are explicitly documented in approved project records. Edit this section to capture agreed assumptions before client sign-off.";

  const constraintsContent =
    constraintReqs.length > 0
      ? constraintReqs.map(formatApprovedRequirementDetail).join("\n\n")
      : "No developer-approved constraints or external dependencies have been recorded yet.";

  const deliverablesContent =
    `Specific deliverable packages beyond implementation and verification of the ${approvedRequirements.length} developer-approved requirement(s) in Scope Inclusions have not been itemized separately. Edit this section to document concrete release artifacts and handoff criteria.`;

  const sections: BriefSectionData[] = [
    {
      id: createId(),
      key: "overview",
      title: "Project Overview",
      content: overviewLines.join("\n"),
      order: 0,
      sourceRequirementIds: [],
    },
    {
      id: createId(),
      key: "custom",
      title: "Project Objectives",
      content: objectivesContent,
      order: 1,
      sourceRequirementIds: keyObjectiveReqs.map((req) => req.id),
    },
    {
      id: createId(),
      key: "functional_requirements",
      title: "Approved Functional Requirements",
      content: functionalContent,
      order: 2,
      sourceRequirementIds: functionalReqs.map((req) => req.id),
    },
    {
      id: createId(),
      key: "functional_requirements",
      title: "Approved Non-Functional & Technical Requirements",
      content: nonFunctionalContent,
      order: 3,
      sourceRequirementIds: nonFunctionalReqs.map((req) => req.id),
    },
    {
      id: createId(),
      key: "scope",
      title: "Scope Inclusions",
      content: scopeInclusionsLines.join("\n"),
      order: 4,
      sourceRequirementIds: approvedRequirements.map((req) => req.id),
    },
    {
      id: createId(),
      key: "scope",
      title: "Scope Exclusions",
      content: scopeExclusionsContent,
      order: 5,
      sourceRequirementIds: Array.from(
        new Set(
          documentedExclusions
            .map((e) => e.reqId)
            .filter((id): id is string => Boolean(id && approvedIdSet.has(id))),
        ),
      ),
    },
    {
      id: createId(),
      key: "custom",
      title: "Accepted Clarifications",
      content: acceptedClarificationsContent,
      order: 6,
      sourceRequirementIds: clarificationLinkedApprovedIds,
    },
    {
      id: createId(),
      key: "open_questions",
      title: "Unresolved Decisions & Missing Information",
      content: unresolvedLines.join("\n"),
      order: 7,
      sourceRequirementIds: [],
    },
    {
      id: createId(),
      key: "assumptions",
      title: "Known Assumptions",
      content: assumptionsContent,
      order: 8,
      sourceRequirementIds: Array.from(
        new Set(
          assumptionEntries
            .map((e) => e.reqId)
            .filter((id): id is string => Boolean(id && approvedIdSet.has(id))),
        ),
      ),
    },
    {
      id: createId(),
      key: "constraints",
      title: "Constraints & Dependencies",
      content: constraintsContent,
      order: 9,
      sourceRequirementIds: constraintReqs.map((req) => req.id),
    },
    {
      id: createId(),
      key: "custom",
      title: "Expected Deliverables",
      content: deliverablesContent,
      order: 10,
      sourceRequirementIds: [],
    },
  ];

  const resolvedTitle =
    input.title?.trim() || `${input.project.name} — Approved Project Brief`;
  const summary = `${input.project.name}: ${approvedRequirements.length} approved requirement(s), ${acceptedClarifications.length} accepted clarification(s), ${unresolvedMissingInfo.length} unresolved decision(s).`;

  return {
    title: resolvedTitle.slice(0, 180),
    summary,
    sections,
    approvedRequirementIds: approvedRequirements.map((req) => req.id),
    unresolvedMissingInfoIds: unresolvedMissingInfo.map((item) => item.id),
  };
}

function mapRequirementBriefRow(row: RequirementBriefRow): RequirementBrief {
  const rawSections = Array.isArray(row.sections) ? row.sections : [];
  const parsedSections: BriefSectionData[] = [];

  for (const item of rawSections) {
    const parsed = briefSectionSchema.safeParse(item);
    if (parsed.success) {
      parsedSections.push(parsed.data);
    }
  }

  parsedSections.sort((a, b) => a.order - b.order);

  return {
    id: row.id,
    projectId: row.project_id,
    version: row.version,
    status: row.status,
    title: row.title,
    summary: row.summary,
    sections: parsedSections,
    approvedRequirementIds: row.approved_requirement_ids ?? [],
    unresolvedMissingInfoIds: row.unresolved_missing_info_ids ?? [],
    generatedAt: row.generated_at,
    updatedAt: row.updated_at,
  };
}

function buildUnexpectedBriefRpcError(
  operation: string,
  detail: string,
): AppError {
  return new AppError({
    code: "INTERNAL_ERROR",
    message: `${operation} returned an unexpected database payload: ${detail}`,
    status: 500,
    exposeMessage: false,
    exposeDetails: false,
  });
}

function setsDiffer(a: readonly string[], b: readonly string[]): boolean {
  const setA = new Set(a);
  const setB = new Set(b);
  if (setA.size !== setB.size) return true;
  for (const item of setA) {
    if (!setB.has(item)) return true;
  }
  return false;
}

export class SupabaseBriefService
  extends SupabaseDomainService
  implements BriefService
{
  constructor(dependencies?: SupabaseServiceDependencies) {
    super(dependencies);
  }

  private async verifyOwnedProject(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<ProjectBriefRow> {
    const validProjectId = uuidSchema.parse(projectId);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data, error } = await supabase
      .from("projects")
      .select("id, owner_id, name, client_name, summary, status")
      .eq("id", validProjectId)
      .eq("owner_id", userId)
      .maybeSingle();

    const project = this.unwrapNullableResult(
      { data: (data as ProjectBriefRow | null) ?? null, error },
      "verify brief project ownership",
      requestId,
    );
    if (!project) {
      throw new NotFoundAppError("Project was not found.");
    }

    this.assertOwnership(project.owner_id, ctx);
    return project;
  }

  /**
   * Returns the latest saved project brief version for an owned project, or null.
   */
  async getLatestBrief(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<RequirementBrief | null> {
    const summary = await this.getLatestBriefSummary(ctx, projectId);
    return summary.brief;
  }

  /**
   * Returns the latest saved brief, version metadata, and read-only staleness
   * indicators comparing current approved scope/clarifications to the snapshot.
   */
  async getLatestBriefSummary(
    ctx: ServiceContext,
    projectId: string,
  ): Promise<BriefSummaryResult> {
    const project = await this.verifyOwnedProject(ctx, projectId);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data, error } = await supabase
      .from("requirement_briefs")
      .select(BRIEF_COLUMNS)
      .eq("project_id", project.id)
      .eq("owner_id", userId)
      .order("version", { ascending: false });

    const briefRows = this.unwrapListResult(
      { data: (data as RequirementBriefRow[] | null) ?? null, error },
      "list requirement briefs",
      requestId,
    );
    for (const row of briefRows) {
      this.assertOwnership(row.owner_id, ctx);
    }

    const latestRow = briefRows[0] ?? null;
    const latest = latestRow ? mapRequirementBriefRow(latestRow) : null;
    const versions: BriefVersionInfo[] = briefRows.map((row) => ({
      id: row.id,
      version: row.version,
      status: row.status,
      generatedAt: row.generated_at,
      updatedAt: row.updated_at,
    }));

    if (!latest) {
      return {
        brief: null,
        versionCount: 0,
        versions: [],
        freshness: null,
      };
    }

    const [reqRes, missingRes, respRes] = await Promise.all([
      supabase
        .from("requirements")
        .select("id, owner_id, approval_status")
        .eq("project_id", project.id)
        .eq("owner_id", userId),
      supabase
        .from("missing_information")
        .select("id, owner_id, status")
        .eq("project_id", project.id)
        .eq("owner_id", userId),
      supabase
        .from("clarification_responses")
        .select("id, owner_id, review_status, reviewed_at")
        .eq("project_id", project.id)
        .eq("owner_id", userId),
    ]);

    const reqRows = this.unwrapListResult(
      { data: (reqRes.data as RequirementStatusRow[] | null) ?? null, error: reqRes.error },
      "check brief requirement freshness",
      requestId,
    );
    for (const r of reqRows) this.assertOwnership(r.owner_id, ctx);

    const missingRows = this.unwrapListResult(
      { data: (missingRes.data as MissingInfoStatusRow[] | null) ?? null, error: missingRes.error },
      "check brief missing information freshness",
      requestId,
    );
    for (const m of missingRows) this.assertOwnership(m.owner_id, ctx);

    const respRows = this.unwrapListResult(
      { data: (respRes.data as ClarificationResponseStatusRow[] | null) ?? null, error: respRes.error },
      "check brief clarification freshness",
      requestId,
    );
    for (const resp of respRows) this.assertOwnership(resp.owner_id, ctx);

    const currentApprovedIds = reqRows
      .filter((r) => r.approval_status === "approved")
      .map((r) => r.id);
    const snapshotApprovedSet = new Set(latest.approvedRequirementIds);
    const currentApprovedSet = new Set(currentApprovedIds);

    const newlyApprovedCount = currentApprovedIds.filter(
      (id) => !snapshotApprovedSet.has(id),
    ).length;
    const removedFromApprovedCount = latest.approvedRequirementIds.filter(
      (id) => !currentApprovedSet.has(id),
    ).length;
    const acceptedClarificationsAfterBriefCount = respRows.filter(
      (r) =>
        r.review_status === "approved" &&
        Boolean(r.reviewed_at && r.reviewed_at > latest.generatedAt),
    ).length;
    const currentUnresolvedIds = missingRows
      .filter(
        (m) => m.status === "open" || m.status === "clarification_requested",
      )
      .map((m) => m.id);
    const unresolvedMissingInfoChanged = setsDiffer(
      currentUnresolvedIds,
      latest.unresolvedMissingInfoIds,
    );

    const freshness: BriefFreshnessInfo = {
      hasUpdatesSinceGenerated:
        newlyApprovedCount > 0 ||
        removedFromApprovedCount > 0 ||
        acceptedClarificationsAfterBriefCount > 0 ||
        unresolvedMissingInfoChanged,
      newlyApprovedCount,
      removedFromApprovedCount,
      acceptedClarificationsAfterBriefCount,
      unresolvedMissingInfoChanged,
    };

    return {
      brief: latest,
      versionCount: briefRows.length,
      versions,
      freshness,
    };
  }

  /**
   * Deterministically generates and persists a new requirement_briefs version
   * using create_requirement_brief_version. Requires >= 1 approved requirement
   * and explicit confirmation (`confirmRegenerate: true`) when replacing a saved brief.
   */
  async generateBrief(
    ctx: ServiceContext,
    input: GenerateBriefOptions,
  ): Promise<RequirementBrief> {
    const parsed = generateBriefInputSchema.parse(input);
    const project = await this.verifyOwnedProject(ctx, parsed.projectId);
    if (project.status === "archived") {
      throw new ConflictAppError(
        "Cannot generate or modify project briefs for an archived project.",
      );
    }

    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data: existingData, error: existingError } = await supabase
      .from("requirement_briefs")
      .select("id, owner_id, version")
      .eq("project_id", project.id)
      .eq("owner_id", userId)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle();

    const existingLatest = this.unwrapNullableResult(
      {
        data:
          (existingData as Pick<
            RequirementBriefRow,
            "id" | "owner_id" | "version"
          > | null) ?? null,
        error: existingError,
      },
      "check existing project brief version",
      requestId,
    );
    if (existingLatest) {
      this.assertOwnership(existingLatest.owner_id, ctx);
      if (parsed.confirmRegenerate !== true) {
        throw new ConflictAppError(
          `A project brief (version ${existingLatest.version}) already exists. Confirm regeneration (confirmRegenerate: true) to create a new version without silently overwriting saved edits.`,
        );
      }
    }

    const [requirements, missingInformation, clarifications] =
      await Promise.all([
        requirementService.listByProject(ctx, project.id),
        requirementService.listMissingInfoByProject(ctx, project.id),
        clarificationService.listByProject(ctx, project.id),
      ]);

    const approvedRequirements = requirements.filter(
      (req) => req.approvalStatus === "approved",
    );
    if (approvedRequirements.length === 0) {
      throw new UnprocessableAppError(
        "At least one developer-approved requirement is required before generating a project brief.",
      );
    }

    const unresolvedBlockersCount = missingInformation.filter(
      (item) =>
        item.status === "open" || item.status === "clarification_requested",
    ).length;
    const pendingClarificationResponsesCount = clarifications.reduce(
      (sum, question) =>
        sum +
        question.responses.filter(
          (resp) => resp.reviewStatus === "pending_review",
        ).length,
      0,
    );

    if (
      parsed.includeUnresolvedBlockers === false &&
      (unresolvedBlockersCount > 0 || pendingClarificationResponsesCount > 0)
    ) {
      throw new UnprocessableAppError(
        "Resolve open missing decisions and pending clarification responses before generating a blocker-free brief.",
      );
    }

    const draft = buildDeterministicBriefDraft({
      project: {
        id: project.id,
        name: project.name,
        clientName: project.client_name,
        summary: project.summary,
        status: project.status,
      },
      requirements,
      clarifications,
      missingInformation,
      ...(parsed.title ? { title: parsed.title } : {}),
    });

    const { data: rpcData, error: rpcError } = await supabase.rpc(
      "create_requirement_brief_version",
      {
        p_project_id: project.id,
        p_title: draft.title,
        p_summary: draft.summary,
        p_sections:
          draft.sections as unknown as Database["public"]["Functions"]["create_requirement_brief_version"]["Args"]["p_sections"],
        p_approved_requirement_ids: draft.approvedRequirementIds,
        p_unresolved_missing_info_ids: draft.unresolvedMissingInfoIds,
        p_status: "draft",
      },
    );

    if (rpcError) {
      this.handleDatabaseError(
        rpcError,
        "create requirement brief version",
        requestId,
      );
    }

    const row = Array.isArray(rpcData)
      ? (rpcData[0] as RequirementBriefRow | undefined)
      : (rpcData as RequirementBriefRow | null);
    if (!row || typeof row !== "object" || typeof row.id !== "string") {
      throw buildUnexpectedBriefRpcError(
        "create_requirement_brief_version",
        "missing brief row",
      );
    }
    this.assertOwnership(row.owner_id, ctx);

    return mapRequirementBriefRow(row);
  }

  /**
   * Atomically updates an editable brief section title/content or brief-level
   * lifecycle status via update_requirement_brief_section. Enforces immutable
   * `finalized` brief versions (409) and archived project locks (409).
   */
  async updateSection(
    ctx: ServiceContext,
    input: UpdateBriefSectionInput,
  ): Promise<RequirementBrief> {
    const parsed = updateBriefSectionInputSchema.parse(input);
    const { userId, supabase, requestId } = this.getAuthenticatedContext(ctx);

    const { data: existingData, error: existingError } = await supabase
      .from("requirement_briefs")
      .select(BRIEF_COLUMNS)
      .eq("id", parsed.briefId)
      .eq("owner_id", userId)
      .maybeSingle();

    const existing = this.unwrapNullableResult(
      { data: (existingData as RequirementBriefRow | null) ?? null, error: existingError },
      "load requirement brief for update",
      requestId,
    );
    if (!existing) {
      throw new NotFoundAppError("Requirement brief was not found.");
    }
    this.assertOwnership(existing.owner_id, ctx);

    const project = await this.verifyOwnedProject(ctx, existing.project_id);
    if (project.status === "archived") {
      throw new ConflictAppError(
        "Cannot edit requirement briefs for an archived project.",
      );
    }

    if (existing.status === "finalized") {
      throw new ConflictAppError(
        "Finalized brief versions are immutable. Regenerate a new brief version to make edits.",
      );
    }

    const existingMapped = mapRequirementBriefRow(existing);
    const hasSection = existingMapped.sections.some(
      (section) => section.id === parsed.sectionId,
    );
    if (!hasSection) {
      throw new NotFoundAppError("Brief section was not found.");
    }

    const { data: rpcData, error: rpcError } = await supabase.rpc(
      "update_requirement_brief_section",
      {
        p_brief_id: parsed.briefId,
        p_section_id: parsed.sectionId,
        p_title: parsed.title ?? null,
        p_content: parsed.content ?? null,
        p_status: parsed.status ?? null,
      },
    );

    if (rpcError) {
      this.handleDatabaseError(
        rpcError,
        "update requirement brief section",
        requestId,
      );
    }

    const row = Array.isArray(rpcData)
      ? (rpcData[0] as RequirementBriefRow | undefined)
      : (rpcData as RequirementBriefRow | null);
    if (!row || typeof row !== "object" || typeof row.id !== "string") {
      throw buildUnexpectedBriefRpcError(
        "update_requirement_brief_section",
        "missing brief row",
      );
    }
    this.assertOwnership(row.owner_id, ctx);

    return mapRequirementBriefRow(row);
  }
}

export const briefService: BriefService = new SupabaseBriefService();
