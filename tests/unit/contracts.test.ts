import { describe, expect, it, vi } from "vitest";
import { ANALYSIS_RUN_STATUSES, type Database } from "@/types";
import {
  ConfigurationAppError,
  NotFoundAppError,
  sanitizeErrorMessage,
} from "@/lib/api/errors";
import { handleRouteError } from "@/lib/api/handler";
import { assertResourceOwnership } from "@/lib/auth/session";
import {
  canAttachClarificationEvidence,
  canCreateChecklistTaskFromRequirement,
  canDeveloperReviewRequirement,
  isRequirementExcludedFromReadiness,
  isRequirementSuperseded,
  isValidAnalysisRunTransition,
  requiresDeveloperClarificationReview,
  resolveClarificationEvidenceTargets,
} from "@/lib/domain-guards";
import {
  GeminiConfigurationError,
  GeminiGroundingError,
  GeminiInvalidOutputError,
  GeminiTimeoutError,
  GeminiUpstreamError,
} from "@/lib/gemini/errors";
import { SAMPLE_AI_ANALYSIS_FIXTURE } from "@/lib/gemini/fixtures/sample-analysis";
import {
  buildReadinessMetrics,
  evaluateStarterReadiness,
  normalizeReadinessMetrics,
} from "@/lib/scoring/readiness";
import {
  aiAnalysisStructuredOutputSchema,
  aiPersistedSourceEvidenceSchema,
  analysisRunStatusSchema,
  clarificationSourceEvidenceSchema,
  clientInstructionSourceEvidenceSchema,
  createClarificationQuestionInputSchema,
  createProjectInputSchema,
  createRequirementInputSchema,
  idempotencyKeySchema,
  multiSourceAnalysisRequestSchema,
  requirementApprovalActionSchema,
  requirementSchema,
  reviewClarificationResponseInputSchema,
  runAnalysisPayloadSchema,
  runAnalysisRequestSchema,
  selectedSourcesAnalysisRequestSchema,
  sourceEvidenceSchema,
} from "@/lib/validation";
import {
  assertChecklistRequirementEligible,
  assertClarificationResponseApprovedForEvidence,
  buildClarificationEvidenceDraft,
  DomainInvariantError,
  mapAiEvidenceToPersistedDraft,
  mapAiRequirementToDraft,
  resolveAnalysisRunSourceForAiEvidence,
} from "@/services";

describe("shared contracts and domain invariants", () => {
  it("validates the synthetic Gemini AI analysis fixture", () => {
    const parsed = aiAnalysisStructuredOutputSchema.safeParse(
      SAMPLE_AI_ANALYSIS_FIXTURE,
    );
    expect(parsed.success).toBe(true);
  });

  it("rejects AI-confirmed requirements that lack source evidence", () => {
    const invalidFixture = {
      ...SAMPLE_AI_ANALYSIS_FIXTURE,
      confirmedRequirements: [
        {
          ...SAMPLE_AI_ANALYSIS_FIXTURE.confirmedRequirements[0],
          evidence: [],
        },
      ],
    };

    const parsed = aiAnalysisStructuredOutputSchema.safeParse(invalidFixture);
    expect(parsed.success).toBe(false);
  });

  it("keeps AI confirmed distinct from developer approved when mapping drafts", () => {
    const confirmedCandidate =
      SAMPLE_AI_ANALYSIS_FIXTURE.confirmedRequirements[0]!;
    const draft = mapAiRequirementToDraft(
      "11111111-1111-4111-8111-111111111111",
      "REQ-001",
      confirmedCandidate,
    );

    expect(draft.classification).toBe("confirmed");
    expect(draft.approvalStatus).toBe("pending");
    expect(draft.importance.weightedScore).toBe(7.75);
    expect(canCreateChecklistTaskFromRequirement(draft)).toBe(false);
  });

  it("enforces developer approval before creating checklist tasks", () => {
    expect(
      canCreateChecklistTaskFromRequirement({ approvalStatus: "approved" }),
    ).toBe(true);
    expect(
      canCreateChecklistTaskFromRequirement({ approvalStatus: "pending" }),
    ).toBe(false);
    expect(
      canCreateChecklistTaskFromRequirement({ approvalStatus: "rejected" }),
    ).toBe(false);
    expect(
      canCreateChecklistTaskFromRequirement({
        approvalStatus: "needs_revision",
      }),
    ).toBe(false);

    expect(() =>
      assertChecklistRequirementEligible({
        id: "22222222-2222-4222-8222-222222222222",
        approvalStatus: "pending",
      }),
    ).toThrow(DomainInvariantError);
  });

  it("requires developer review for pending clarification responses", () => {
    expect(
      requiresDeveloperClarificationReview({ reviewStatus: "pending_review" }),
    ).toBe(true);
    expect(
      requiresDeveloperClarificationReview({ reviewStatus: "needs_followup" }),
    ).toBe(true);
    expect(
      requiresDeveloperClarificationReview({ reviewStatus: "approved" }),
    ).toBe(false);
  });

  it("validates project and approval payloads with Zod", () => {
    expect(
      createProjectInputSchema.safeParse({ name: "" }).success,
    ).toBe(false);

    expect(
      requirementApprovalActionSchema.safeParse({
        requirementId: "not-a-uuid",
        approvalStatus: "approved",
      }).success,
    ).toBe(false);
  });

  it("produces explainable readiness reasons for blocked and ready projects", () => {
    const emptyReadiness = evaluateStarterReadiness({
      projectId: "11111111-1111-4111-8111-111111111111",
      metrics: {
        totalRequirements: 0,
        confirmedRequirements: 0,
        unclearRequirements: 0,
        approvedRequirements: 0,
        openMissingInfoCount: 0,
        pendingClarificationReviewCount: 0,
        checklistTaskCount: 0,
      },
    });

    expect(emptyReadiness.status).toBe("not_ready");
    expect(emptyReadiness.isBriefReady).toBe(false);
    expect(emptyReadiness.reasons[0]?.code).toBe("NO_REQUIREMENTS_EXTRACTED");

    const readyProject = evaluateStarterReadiness({
      projectId: "11111111-1111-4111-8111-111111111111",
      metrics: {
        totalRequirements: 4,
        confirmedRequirements: 4,
        unclearRequirements: 0,
        approvedRequirements: 4,
        openMissingInfoCount: 0,
        pendingClarificationReviewCount: 0,
        checklistTaskCount: 4,
      },
    });

    expect(readyProject.status).toBe("ready");
    expect(readyProject.score).toBe(100);
    expect(readyProject.isBriefReady).toBe(true);
    expect(readyProject.reasons.some((r) => r.severity === "pass")).toBe(true);
  });

  it("rejects AI-unclear requirements that lack source evidence", () => {
    const invalidUnclearFixture = {
      ...SAMPLE_AI_ANALYSIS_FIXTURE,
      unclearRequirements: [
        {
          ...SAMPLE_AI_ANALYSIS_FIXTURE.unclearRequirements[0]!,
          evidence: [],
        },
      ],
    };

    const parsed = aiAnalysisStructuredOutputSchema.safeParse(
      invalidUnclearFixture,
    );
    expect(parsed.success).toBe(false);
  });

  it("never adds importancePercentage on importance assessments or mapped drafts", () => {
    const confirmedCandidate =
      SAMPLE_AI_ANALYSIS_FIXTURE.confirmedRequirements[0]!;
    const draft = mapAiRequirementToDraft(
      "11111111-1111-4111-8111-111111111111",
      "REQ-001",
      confirmedCandidate,
    );

    expect("importancePercentage" in draft.importance).toBe(false);
    expect(Object.keys(draft.importance).sort()).toEqual([
      "factors",
      "priorityBand",
      "rationale",
      "weightedScore",
    ]);
  });

  it("enforces superseded, review, and clarification evidence guards", () => {
    expect(isRequirementSuperseded({ approvalStatus: "superseded" })).toBe(true);
    expect(isRequirementSuperseded({ approvalStatus: "pending" })).toBe(false);

    expect(
      canDeveloperReviewRequirement({ approvalStatus: "superseded" }),
    ).toBe(false);
    expect(canDeveloperReviewRequirement({ approvalStatus: "pending" })).toBe(
      true,
    );

    expect(
      isRequirementExcludedFromReadiness({ approvalStatus: "rejected" }),
    ).toBe(true);
    expect(
      isRequirementExcludedFromReadiness({ approvalStatus: "superseded" }),
    ).toBe(true);
    expect(
      isRequirementExcludedFromReadiness({ approvalStatus: "approved" }),
    ).toBe(false);

    expect(
      canCreateChecklistTaskFromRequirement({ approvalStatus: "superseded" }),
    ).toBe(false);

    expect(canAttachClarificationEvidence({ reviewStatus: "approved" })).toBe(
      true,
    );
    expect(
      canAttachClarificationEvidence({ reviewStatus: "pending_review" }),
    ).toBe(false);
    expect(
      canAttachClarificationEvidence({ reviewStatus: "needs_followup" }),
    ).toBe(false);
    expect(canAttachClarificationEvidence({ reviewStatus: "rejected" })).toBe(
      false,
    );
  });

  it("rejects client attempts to set superseded or pending via requirementApprovalActionSchema", () => {
    const supersededAttempt = requirementApprovalActionSchema.safeParse({
      requirementId: "11111111-1111-4111-8111-111111111111",
      approvalStatus: "superseded",
    });
    expect(supersededAttempt.success).toBe(false);

    const pendingAttempt = requirementApprovalActionSchema.safeParse({
      requirementId: "11111111-1111-4111-8111-111111111111",
      approvalStatus: "pending",
    });
    expect(pendingAttempt.success).toBe(false);
  });

  it("validates single-source and multi-source analysis contracts with approved bounds", () => {
    const projectId = "11111111-1111-4111-8111-111111111111";

    const singleParsed = runAnalysisRequestSchema.safeParse({
      projectId,
      sourceText: "Client requires email login and audit logs for all admins.",
    });
    expect(singleParsed.success).toBe(true);
    if (singleParsed.success) {
      expect(singleParsed.data.reanalysisMode).toBe("append");
    }

    const validSources = Array.from({ length: 10 }, (_, idx) => ({
      sourceTempKey: `src-${idx + 1}`,
      sourceType: "document" as const,
      sourceLabel: `Document ${idx + 1}`,
      sourceText: "Detailed requirement note covering authentication and roles.",
    }));
    expect(
      multiSourceAnalysisRequestSchema.safeParse({
        projectId,
        sources: validSources,
      }).success,
    ).toBe(true);

    // Rejects > 10 sources
    expect(
      multiSourceAnalysisRequestSchema.safeParse({
        projectId,
        sources: [
          ...validSources,
          {
            sourceTempKey: "src-11",
            sourceType: "document",
            sourceLabel: "Document 11",
            sourceText: "Overflow source beyond ten allowed sources per run.",
          },
        ],
      }).success,
    ).toBe(false);

    // Rejects > 50,000 characters in one source
    expect(
      multiSourceAnalysisRequestSchema.safeParse({
        projectId,
        sources: [
          {
            sourceTempKey: "src-big",
            sourceType: "document",
            sourceLabel: "Oversized Source",
            sourceText: "x".repeat(50_001),
          },
        ],
      }).success,
    ).toBe(false);

    // Rejects > 180,000 aggregate characters even when each source <= 50,000
    expect(
      multiSourceAnalysisRequestSchema.safeParse({
        projectId,
        sources: Array.from({ length: 4 }, (_, idx) => ({
          sourceTempKey: `agg-${idx + 1}`,
          sourceType: "document" as const,
          sourceLabel: `Chunk ${idx + 1}`,
          sourceText: "y".repeat(46_000),
        })),
      }).success,
    ).toBe(false);

    // Rejects duplicate sourceTempKey
    expect(
      multiSourceAnalysisRequestSchema.safeParse({
        projectId,
        sources: [
          validSources[0]!,
          {
            ...validSources[1]!,
            sourceTempKey: validSources[0]!.sourceTempKey,
          },
        ],
      }).success,
    ).toBe(false);

    // Rejects duplicate (sourceType, sourceLabel)
    expect(
      multiSourceAnalysisRequestSchema.safeParse({
        projectId,
        sources: [
          validSources[0]!,
          {
            ...validSources[1]!,
            sourceLabel: ` ${validSources[0]!.sourceLabel.toLowerCase()} `,
          },
        ],
      }).success,
    ).toBe(false);

    // Rejects ambiguous payload mixing sourceText and sources or sourceIds
    expect(
      runAnalysisPayloadSchema.safeParse({
        projectId,
        sourceText: "Client wants OAuth login with audit history.",
        sources: [validSources[0]!],
      }).success,
    ).toBe(false);

    expect(
      runAnalysisPayloadSchema.safeParse({
        projectId,
        sourceText: "Client wants OAuth login with audit history.",
        sourceIds: ["22222222-2222-4222-8222-222222222222"],
      }).success,
    ).toBe(false);

    expect(
      selectedSourcesAnalysisRequestSchema.safeParse({
        projectId,
        sourceIds: ["22222222-2222-4222-8222-222222222222"],
      }).success,
    ).toBe(true);

    expect(
      selectedSourcesAnalysisRequestSchema.safeParse({
        projectId,
        sourceIds: [
          "22222222-2222-4222-8222-222222222222",
          "22222222-2222-4222-8222-222222222222",
        ],
      }).success,
    ).toBe(false);

    expect(idempotencyKeySchema.safeParse("").success).toBe(false);
    expect(idempotencyKeySchema.safeParse("req key with spaces").success).toBe(
      false,
    );
    expect(idempotencyKeySchema.safeParse("idem-key-123").success).toBe(true);
  });

  it("excludes rejected and superseded requirements from readiness approval denominator", () => {
    const metrics = buildReadinessMetrics({
      requirements: [
        { classification: "confirmed", approvalStatus: "approved" },
        { classification: "unclear", approvalStatus: "approved" },
        { classification: "confirmed", approvalStatus: "rejected" },
        { classification: "confirmed", approvalStatus: "superseded" },
        { classification: "unclear", approvalStatus: "superseded" },
      ],
      missingInformation: [{ status: "resolved" }, { status: "dismissed" }],
      clarificationResponses: [{ reviewStatus: "approved" }],
      checklistTaskCount: 2,
    });

    expect(metrics.totalRequirements).toBe(2);
    expect(metrics.approvedRequirements).toBe(2);
    expect(metrics.rejectedRequirements).toBe(1);
    expect(metrics.supersededRequirements).toBe(2);

    const readiness = evaluateStarterReadiness({
      projectId: "11111111-1111-4111-8111-111111111111",
      metrics,
    });

    expect(readiness.status).toBe("ready");
    expect(readiness.score).toBe(100);
    expect(readiness.isBriefReady).toBe(true);
  });

  it("returns 404 NOT_FOUND for unowned or nonexistent resource checks", () => {
    const unowned = assertResourceOwnership("owner-a", "owner-b", "req-404");
    expect(unowned.ok).toBe(false);
    if (!unowned.ok) {
      expect(unowned.response.status).toBe(404);
      expect(unowned.response.headers.get("x-request-id")).toBe("req-404");
    }

    const missingOwner = assertResourceOwnership(null, "owner-b", "req-null");
    expect(missingOwner.ok).toBe(false);
    if (!missingOwner.ok) {
      expect(missingOwner.response.status).toBe(404);
    }

    expect(assertResourceOwnership("owner-a", "owner-a").ok).toBe(true);
  });

  it("redacts secrets and handles AppError and GeminiError safely without internal leaks", async () => {
    expect(
      sanitizeErrorMessage(
        "Request to https://example.com?key=AIzaFakeSecret123456 with Bearer tok_abc DETAIL: Failing row contains (secret)",
      ),
    ).not.toContain("AIzaFakeSecret123456");

    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const notFoundRes = handleRouteError(
        new NotFoundAppError("Project not found."),
        "req-nf",
      );
      expect(notFoundRes.status).toBe(404);
      expect(notFoundRes.headers.get("x-request-id")).toBe("req-nf");

      const hidden500Res = handleRouteError(
        new ConfigurationAppError(
          "DATABASE_URL=postgres://secret?key=AIzaLeak999999999 failed",
        ),
        "req-cfg",
      );
      const hidden500Body = (await hidden500Res.json()) as {
        error: { code: string; message: string; details?: unknown };
      };
      expect(hidden500Res.status).toBe(503);
      expect(hidden500Body.error.code).toBe("CONFIGURATION_ERROR");
      expect(hidden500Body.error.message).not.toContain("AIzaLeak");
      expect(hidden500Body.error.details).toBeUndefined();

      const geminiTimeoutRes = handleRouteError(
        new GeminiTimeoutError(25000),
        "req-gt",
      );
      expect(geminiTimeoutRes.status).toBe(504);

      const geminiConfigRes = handleRouteError(
        new GeminiConfigurationError("Missing GEMINI_API_KEY AIzaHiddenKey12345"),
        "req-gc",
      );
      const geminiConfigBody = (await geminiConfigRes.json()) as {
        error: { code: string; message: string };
      };
      expect(geminiConfigRes.status).toBe(503);
      expect(geminiConfigBody.error.code).toBe("CONFIGURATION_ERROR");
      expect(geminiConfigBody.error.message).not.toContain("AIzaHiddenKey");

      const geminiUpstreamRes = handleRouteError(
        new GeminiUpstreamError("Failed call with ?key=AIzaUpstreamSecret123"),
        "req-gu",
      );
      expect(geminiUpstreamRes.status).toBe(502);

      const geminiInvalidRes = handleRouteError(
        new GeminiInvalidOutputError("SCHEMA_VALIDATION_FAILED", "Bad JSON", {
          validationIssues: [
            { path: "confirmedRequirements.0", message: "Invalid", code: "custom" },
          ],
        }),
        "req-gi",
      );
      const geminiInvalidBody = (await geminiInvalidRes.json()) as {
        error: { code: string; details?: { issueCount?: number; reason?: string } };
      };
      expect(geminiInvalidRes.status).toBe(502);
      expect(geminiInvalidBody.error.code).toBe("AI_INVALID_OUTPUT");
      expect(geminiInvalidBody.error.details?.issueCount).toBe(1);

      const geminiGroundingRes = handleRouteError(
        new GeminiGroundingError([
          {
            code: "UNGROUNDED_EVIDENCE_EXCERPT",
            targetType: "requirement",
            tempKey: "req-1",
            message: "Confidential source excerpt leaked here",
          },
        ]),
        "req-gg",
      );
      const geminiGroundingBody = (await geminiGroundingRes.json()) as {
        error: {
          code: string;
          message: string;
          details?: { issueCount?: number; issueCodes?: string[] };
        };
      };
      expect(geminiGroundingRes.status).toBe(502);
      expect(geminiGroundingBody.error.code).toBe("GROUNDING_ERROR");
      expect(JSON.stringify(geminiGroundingBody)).not.toContain(
        "Confidential source excerpt",
      );

      const rawErrorRes = handleRouteError(
        new Error("Unexpected crash with AIzaRawCrashSecret12345"),
        "req-500",
      );
      const rawErrorBody = (await rawErrorRes.json()) as {
        error: { code: string; message: string; details?: unknown };
      };
      expect(rawErrorRes.status).toBe(500);
      expect(rawErrorBody.error.code).toBe("INTERNAL_ERROR");
      expect(rawErrorBody.error.message).toBe(
        "An unexpected server error occurred.",
      );
      expect(rawErrorBody.error.details).toBeUndefined();
      expect(consoleSpy).toHaveBeenCalled();
      expect(JSON.stringify(consoleSpy.mock.calls)).not.toContain(
        "AIzaRawCrashSecret12345",
      );
    } finally {
      consoleSpy.mockRestore();
    }
  });

  it("enforces approved Milestone 1.2 analysis-run statuses and transitions", () => {
    expect([...ANALYSIS_RUN_STATUSES]).toEqual([
      "running",
      "completed",
      "failed",
    ]);
    expect(analysisRunStatusSchema.safeParse("running").success).toBe(true);
    expect(analysisRunStatusSchema.safeParse("completed").success).toBe(true);
    expect(analysisRunStatusSchema.safeParse("failed").success).toBe(true);
    expect(analysisRunStatusSchema.safeParse("queued").success).toBe(false);
    expect(analysisRunStatusSchema.safeParse("cancelled").success).toBe(false);

    expect(isValidAnalysisRunTransition("running", "completed")).toBe(true);
    expect(isValidAnalysisRunTransition("running", "failed")).toBe(true);
    expect(isValidAnalysisRunTransition("running", "running")).toBe(true);
    expect(isValidAnalysisRunTransition("failed", "running")).toBe(true);
    expect(isValidAnalysisRunTransition("failed", "completed")).toBe(false);
    expect(isValidAnalysisRunTransition("completed", "running")).toBe(false);
    expect(isValidAnalysisRunTransition("completed", "failed")).toBe(false);
  });

  it("preserves distinct AI-source and clarification-response evidence provenance", () => {
    const id1 = "11111111-1111-4111-8111-111111111111";
    const id2 = "22222222-2222-4222-8222-222222222222";
    const id3 = "33333333-3333-4333-8333-333333333333";

    const aiEvidence = sourceEvidenceSchema.safeParse({
      id: id1,
      sourceType: "document",
      sourceLabel: "Product Brief",
      excerpt: "All workspace routes require authenticated owners.",
      locationHint: "Paragraph 1",
      confidenceNote: null,
      analysisRunId: id2,
      analysisRunSourceId: id3,
      sourceTempKey: "src-1",
      projectSourceId: id1,
      clarificationResponseId: null,
    });
    expect(aiEvidence.success).toBe(true);

    const clarificationEvidence = sourceEvidenceSchema.safeParse({
      id: id1,
      sourceType: "clarification",
      sourceLabel: "Stakeholder Answer #1",
      excerpt: "CSV and PDF exports are required for month-end audits.",
      locationHint: null,
      confidenceNote: "Developer accepted clarification response",
      clarificationResponseId: id2,
    });
    expect(clarificationEvidence.success).toBe(true);

    // Rejects clarificationResponseId on non-clarification evidence
    expect(
      sourceEvidenceSchema.safeParse({
        id: id1,
        sourceType: "email",
        sourceLabel: "Email",
        excerpt: "Confirmed email content.",
        locationHint: null,
        confidenceNote: null,
        clarificationResponseId: id2,
      }).success,
    ).toBe(false);

    // Rejects mixing clarificationResponseId with analysis-run source provenance
    expect(
      sourceEvidenceSchema.safeParse({
        id: id1,
        sourceType: "clarification",
        sourceLabel: "Clarification",
        excerpt: "Confirmed answer.",
        locationHint: null,
        confidenceNote: null,
        clarificationResponseId: id2,
        analysisRunSourceId: id3,
      }).success,
    ).toBe(false);
  });

  it("separates question associations from explicit developer evidence targeting on clarification review", () => {
    const projectId = "11111111-1111-4111-8111-111111111111";
    const reqAssociated = "22222222-2222-4222-8222-222222222222";
    const reqSelected = "33333333-3333-4333-8333-333333333333";
    const responseId = "44444444-4444-4444-8444-444444444444";

    expect(
      createClarificationQuestionInputSchema.safeParse({
        projectId,
        requirementId: reqAssociated,
        associatedRequirementIds: [reqAssociated, reqSelected],
        question: "Which export formats are required?",
      }).success,
    ).toBe(true);

    // Explicitly selected targets allowed when reviewStatus === "approved"
    const approvedWithTargets = reviewClarificationResponseInputSchema.safeParse({
      responseId,
      reviewStatus: "approved",
      evidenceTargetRequirementIds: [reqSelected],
    });
    expect(approvedWithTargets.success).toBe(true);

    // Non-empty targets forbidden on rejected or needs_followup reviews
    expect(
      reviewClarificationResponseInputSchema.safeParse({
        responseId,
        reviewStatus: "rejected",
        evidenceTargetRequirementIds: [reqSelected],
      }).success,
    ).toBe(false);
    expect(
      reviewClarificationResponseInputSchema.safeParse({
        responseId,
        reviewStatus: "needs_followup",
        evidenceTargetRequirementIds: [reqSelected],
      }).success,
    ).toBe(false);

    // Duplicate targets rejected
    expect(
      reviewClarificationResponseInputSchema.safeParse({
        responseId,
        reviewStatus: "approved",
        evidenceTargetRequirementIds: [reqSelected, reqSelected],
      }).success,
    ).toBe(false);

    // Guard returns ONLY explicitly chosen targets and never falls back to question associations
    expect(
      resolveClarificationEvidenceTargets({
        reviewStatus: "approved",
        evidenceTargetRequirementIds: [reqSelected],
      }),
    ).toEqual([reqSelected]);
    expect(
      resolveClarificationEvidenceTargets({
        reviewStatus: "approved",
        evidenceTargetRequirementIds: [],
      }),
    ).toEqual([]);
    expect(
      resolveClarificationEvidenceTargets({
        reviewStatus: "rejected",
        evidenceTargetRequirementIds: [reqSelected],
      }),
    ).toEqual([]);
  });

  it("tracks canonical supersededByRunId lineage without supersededByRequirementId", () => {
    const id1 = "11111111-1111-4111-8111-111111111111";
    const id2 = "22222222-2222-4222-8222-222222222222";

    expect("supersededByRequirementId" in requirementSchema.shape).toBe(false);
    expect("supersededByRunId" in requirementSchema.shape).toBe(true);

    const parsed = requirementSchema.safeParse({
      id: id1,
      projectId: id1,
      code: "REQ-001",
      title: "Support role-based access",
      description: "Admins and viewers must have scoped views.",
      category: "functional",
      classification: "confirmed",
      approvalStatus: "superseded",
      importance: {
        factors: {
          scopeImpact: 8,
          timeCostImpact: 6,
          dependencyImpact: 9,
          urgency: 8,
        },
        weightedScore: 7.75,
        priorityBand: "high",
        rationale: "Core access control requirement.",
      },
      evidence: [],
      clarificationIds: [],
      reviewerNotes: null,
      approvedBy: null,
      approvedAt: null,
      supersededByRunId: id2,
      supersededAt: "2026-12-07T10:00:00.000Z",
      createdAt: "2026-12-07T09:00:00.000Z",
      updatedAt: "2026-12-07T10:00:00.000Z",
    });

    expect(parsed.success).toBe(true);
  });

  it("enforces complete all-or-none AI evidence provenance and slot resolution", () => {
    const id1 = "11111111-1111-4111-8111-111111111111";
    const runId = "22222222-2222-4222-8222-222222222222";
    const runSourceId1 = "33333333-3333-4333-8333-333333333333";
    const runSourceId2 = "44444444-4444-4444-8444-444444444444";
    const projectSourceId1 = "55555555-5555-4555-8555-555555555555";
    const projectSourceId2 = "66666666-6666-4666-8666-666666666666";

    const completeAiEvidence = {
      id: id1,
      sourceType: "document" as const,
      sourceLabel: "Product Brief",
      excerpt: "All workspace routes require authenticated owners.",
      locationHint: "Paragraph 1",
      confidenceNote: "Explicitly specified.",
      analysisRunId: runId,
      analysisRunSourceId: runSourceId1,
      sourceTempKey: "src-1",
      projectSourceId: projectSourceId1,
      clarificationResponseId: null,
    };

    // Complete AI provenance accepted by both schemas
    expect(sourceEvidenceSchema.safeParse(completeAiEvidence).success).toBe(true);
    expect(
      aiPersistedSourceEvidenceSchema.safeParse(completeAiEvidence).success,
    ).toBe(true);

    // Rejects every partial AI provenance combination
    const baseEvidence = {
      id: id1,
      sourceType: "document" as const,
      sourceLabel: "Product Brief",
      excerpt: "All workspace routes require authenticated owners.",
      locationHint: null,
      confidenceNote: null,
    };

    const incompleteCombinations = [
      { analysisRunId: runId },
      { analysisRunSourceId: runSourceId1 },
      { sourceTempKey: "src-1" },
      { projectSourceId: projectSourceId1 },
      { analysisRunId: runId, analysisRunSourceId: runSourceId1 },
      { analysisRunId: runId, sourceTempKey: "src-1" },
      { analysisRunSourceId: runSourceId1, sourceTempKey: "src-1" },
      { analysisRunId: runId, projectSourceId: projectSourceId1 },
      { analysisRunSourceId: runSourceId1, projectSourceId: projectSourceId1 },
    ];

    for (const partialProvenance of incompleteCombinations) {
      expect(
        sourceEvidenceSchema.safeParse({
          ...baseEvidence,
          ...partialProvenance,
        }).success,
      ).toBe(false);
      expect(
        aiPersistedSourceEvidenceSchema.safeParse({
          ...baseEvidence,
          ...partialProvenance,
        }).success,
      ).toBe(false);
    }

    // Slot resolution and persisted draft mapping preserve exact multi-source slot
    const runSources = [
      {
        id: runSourceId1,
        analysisRunId: runId,
        projectSourceId: projectSourceId1,
        sourceTempKey: "src-1",
        sourceType: "transcript" as const,
        sourceLabel: "Kickoff Discovery Call",
      },
      {
        id: runSourceId2,
        analysisRunId: runId,
        projectSourceId: projectSourceId2,
        sourceTempKey: "src-2",
        sourceType: "email" as const,
        sourceLabel: "Client Follow-up Email",
      },
    ];

    const resolvedSlot2 = resolveAnalysisRunSourceForAiEvidence(
      SAMPLE_AI_ANALYSIS_FIXTURE.unclearRequirements[0]!.evidence[0]!,
      runId,
      runSources,
    );
    expect(resolvedSlot2.id).toBe(runSourceId2);
    expect(resolvedSlot2.sourceTempKey).toBe("src-2");

    const draft = mapAiRequirementToDraft(
      id1,
      "REQ-001",
      SAMPLE_AI_ANALYSIS_FIXTURE.confirmedRequirements[0]!,
      {
        analysisRunId: runId,
        runSources,
        generateEvidenceId: () => id1,
      },
    );

    expect(draft.analysisRunId).toBe(runId);
    expect(draft.approvalStatus).toBe("pending");
    expect(draft.evidence[0]).toMatchObject({
      id: id1,
      analysisRunId: runId,
      analysisRunSourceId: runSourceId1,
      sourceTempKey: "src-1",
      projectSourceId: projectSourceId1,
      clarificationResponseId: null,
    });
    expect(sourceEvidenceSchema.safeParse(draft.evidence[0]).success).toBe(true);

    // Rejects unknown sourceTempKey or unmapped source label
    expect(() =>
      mapAiEvidenceToPersistedDraft(
        {
          ...SAMPLE_AI_ANALYSIS_FIXTURE.confirmedRequirements[0]!.evidence[0]!,
          sourceTempKey: "src-99",
        },
        { analysisRunId: runId, runSources },
      ),
    ).toThrow(DomainInvariantError);

    expect(() =>
      resolveAnalysisRunSourceForAiEvidence(
        {
          sourceType: "email",
          sourceLabel: "Unknown Email",
          excerpt: "Some quote",
          locationHint: null,
          confidenceNote: null,
        },
        runId,
        runSources,
      ),
    ).toThrow(DomainInvariantError);
  });

  it("enforces approved clarification response evidence provenance and rejects missing or unapproved responses", () => {
    const evidenceId = "11111111-1111-4111-8111-111111111111";
    const questionId = "22222222-2222-4222-8222-222222222222";
    const responseId = "33333333-3333-4333-8333-333333333333";
    const selectedReqId = "44444444-4444-4444-8444-444444444444";

    // Complete approved clarification provenance accepted
    const validClarificationEvidence = {
      id: evidenceId,
      sourceType: "clarification" as const,
      sourceLabel: "Clarification from CFO",
      excerpt: "Monthly billing exports must support CSV and PDF.",
      locationHint: null,
      confidenceNote: "Developer-approved stakeholder clarification response",
      clarificationResponseId: responseId,
      analysisRunId: null,
      analysisRunSourceId: null,
      sourceTempKey: null,
      projectSourceId: null,
    };
    expect(
      sourceEvidenceSchema.safeParse(validClarificationEvidence).success,
    ).toBe(true);
    expect(
      clarificationSourceEvidenceSchema.safeParse(validClarificationEvidence)
        .success,
    ).toBe(true);

    // Missing clarificationResponseId rejected for clarification evidence
    expect(
      sourceEvidenceSchema.safeParse({
        id: evidenceId,
        sourceType: "clarification",
        sourceLabel: "Clarification without response id",
        excerpt: "Monthly billing exports must support CSV.",
        locationHint: null,
        confidenceNote: null,
      }).success,
    ).toBe(false);
    expect(
      clarificationSourceEvidenceSchema.safeParse({
        id: evidenceId,
        sourceType: "clarification",
        sourceLabel: "Clarification without response id",
        excerpt: "Monthly billing exports must support CSV.",
        locationHint: null,
        confidenceNote: null,
        clarificationResponseId: null,
      }).success,
    ).toBe(false);

    // Unapproved clarification responses rejected
    for (const reviewStatus of [
      "pending_review",
      "needs_followup",
      "rejected",
    ] as const) {
      expect(() =>
        assertClarificationResponseApprovedForEvidence({
          id: responseId,
          reviewStatus,
        }),
      ).toThrow(DomainInvariantError);

      expect(() =>
        buildClarificationEvidenceDraft({
          response: {
            id: responseId,
            questionId,
            responderName: "CFO",
            responseText: "Monthly billing exports must support CSV.",
            reviewStatus,
          },
          evidenceTargetRequirementIds: [selectedReqId],
          generateEvidenceId: () => evidenceId,
        }),
      ).toThrow(DomainInvariantError);
    }

    // Approved clarification builds strict evidence ONLY for explicit targets
    const built = buildClarificationEvidenceDraft({
      response: {
        id: responseId,
        questionId,
        responderName: "CFO",
        responseText: "Monthly billing exports must support CSV and PDF.",
        reviewStatus: "approved",
      },
      evidenceTargetRequirementIds: [selectedReqId],
      generateEvidenceId: () => evidenceId,
    });
    expect(built.targetRequirementIds).toEqual([selectedReqId]);
    expect(built.evidence.clarificationResponseId).toBe(responseId);
    expect(built.evidence.sourceType).toBe("clarification");

    // Rejects creating clarification evidence without explicit target requirement IDs
    expect(() =>
      buildClarificationEvidenceDraft({
        response: {
          id: responseId,
          questionId,
          responderName: "CFO",
          responseText: "Monthly billing exports must support CSV.",
          reviewStatus: "approved",
        },
        evidenceTargetRequirementIds: [],
        generateEvidenceId: () => evidenceId,
      }),
    ).toThrow(DomainInvariantError);
  });

  it("keeps legitimate legacy and non-AI client-instruction evidence valid", () => {
    const id1 = "11111111-1111-4111-8111-111111111111";
    const projectId = "22222222-2222-4222-8222-222222222222";

    for (const sourceType of [
      "document",
      "transcript",
      "email",
      "note",
    ] as const) {
      const legacyEvidence = {
        id: id1,
        sourceType,
        sourceLabel: "Initial Client Specification",
        excerpt: "Admins can export project audit history.",
        locationHint: "Section 2.1",
        confidenceNote: "Client written brief.",
      };

      expect(sourceEvidenceSchema.safeParse(legacyEvidence).success).toBe(true);
      expect(
        clientInstructionSourceEvidenceSchema.safeParse(legacyEvidence).success,
      ).toBe(true);
    }

    expect(
      createRequirementInputSchema.safeParse({
        projectId,
        code: "REQ-MANUAL-001",
        title: "Export audit history",
        description: "Allow admins to export audit logs.",
        category: "functional",
        classification: "confirmed",
        importanceFactors: {
          scopeImpact: 6,
          timeCostImpact: 5,
          dependencyImpact: 4,
          urgency: 5,
        },
        evidence: [
          {
            id: id1,
            sourceType: "document",
            sourceLabel: "Statement of Work",
            excerpt: "Admins can export project audit history.",
            locationHint: "Page 1",
            confidenceNote: null,
          },
        ],
      }).success,
    ).toBe(true);
  });

  it("aligns Database TypeScript table and RPC contracts with B3 migrations", () => {
    type Tables = Database["public"]["Tables"];
    type Functions = Database["public"]["Functions"];

    type HasSupersededReqId = "superseded_by_requirement_id" extends keyof Tables["requirements"]["Row"]
      ? true
      : false;
    type HasImportancePercentage = "importance_percentage" extends keyof Tables["requirements"]["Row"]
      ? true
      : false;

    type HasSupersedeRpcExposed = "supersede_pending_requirements" extends keyof Functions
      ? true
      : false;
    type ReadinessArgs = Functions["compute_project_readiness_metrics"]["Args"];
    type ReadinessOmitsCallerOwner = "p_owner_id" extends keyof ReadinessArgs
      ? false
      : true;

    const securityTypeChecks: [
      HasSupersededReqId,
      HasImportancePercentage,
      HasSupersedeRpcExposed,
      ReadinessOmitsCallerOwner,
    ] = [false, false, false, true];
    expect(securityTypeChecks).toEqual([false, false, false, true]);

    // Verify all 13 B3 tables and all 13 public authenticated RPC names exist at compile time
    const verifiedTables: Array<keyof Tables> = [
      "projects",
      "project_sources",
      "analysis_runs",
      "analysis_run_sources",
      "requirements",
      "requirement_evidence",
      "missing_information",
      "missing_information_requirements",
      "clarification_questions",
      "clarification_responses",
      "requirement_briefs",
      "checklist_tasks",
      "readiness_assessments",
    ];
    const verifiedRpcs: Array<keyof Functions> = [
      "claim_analysis_run",
      "renew_analysis_run_lease",
      "complete_analysis_run_persistence",
      "fail_analysis_run",
      "review_requirement_approval",
      "create_requirement_with_evidence",
      "update_requirement_details",
      "add_client_instruction_evidence",
      "review_clarification_response_atomic",
      "compute_project_readiness_metrics",
      "record_readiness_assessment",
      "create_requirement_brief_version",
      "update_requirement_brief_section",
    ];

    expect(verifiedTables).toHaveLength(13);
    expect(verifiedRpcs).toHaveLength(13);

    // L1: Safely normalize legacy empty '{}' readiness metrics JSONB rows
    expect(normalizeReadinessMetrics({})).toEqual({
      totalRequirements: 0,
      confirmedRequirements: 0,
      unclearRequirements: 0,
      approvedRequirements: 0,
      openMissingInfoCount: 0,
      pendingClarificationReviewCount: 0,
      checklistTaskCount: 0,
    });
    const partialNormalized = normalizeReadinessMetrics({
      totalRequirements: 3,
      approvedRequirements: 2,
      rejectedRequirements: 1,
    });
    expect(partialNormalized).toMatchObject({
      totalRequirements: 3,
      approvedRequirements: 2,
      rejectedRequirements: 1,
    });
    expect("supersededRequirements" in partialNormalized).toBe(false);
  });
});
