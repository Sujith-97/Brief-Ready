import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@google/genai";
import {
  AI_ANALYSIS_STRUCTURED_OUTPUT_JSON_SCHEMA,
  AI_CLASSIFICATION_STAGE_JSON_SCHEMA,
  AI_MISSING_INFO_STAGE_JSON_SCHEMA,
  aiClassificationStageOutputSchema,
  aiMissingInfoStageOutputSchema,
  aiStageCClarificationQuestionSchema,
  aiStageCMissingDecisionSchema,
  analyzeRequirements,
  deduplicateMissingDecisions,
  resolveFinalAnalysisSummary,
  validateAndNormalizeStageBClassification,
} from "@/lib/ai/analyze-requirements";
import {
  GeminiConfigurationError,
  GeminiError,
  GeminiGroundingError,
  GeminiInvalidOutputError,
  GeminiTimeoutError,
  GeminiUpstreamError,
} from "@/lib/gemini/errors";
import { assertAnalysisGrounded } from "@/lib/gemini/grounding";
import { SAMPLE_AI_ANALYSIS_FIXTURE } from "@/lib/gemini/fixtures/sample-analysis";
import {
  BRIEF_A_ECOMMERCE,
  BRIEF_B_COLLEGE,
  BRIEF_C_FREELANCER,
  MILESTONE_6A_EXTRACTION_BASELINE,
} from "../fixtures/ai-evaluation";
import {
  CLASSIFICATION_PROMPT_VERSION,
  EXTRACTION_PROMPT_VERSION,
  MISSING_INFO_PROMPT_VERSION,
} from "@/prompts";
import type { AiAnalysisStructuredOutput } from "@/types";

const mockSdkGenerateContent = vi.fn();

vi.mock("@google/genai", () => {
  class MockApiError extends Error {
    status: number;
    constructor(options: { message: string; status: number }) {
      super(options.message);
      this.name = "ApiError";
      this.status = options.status;
    }
  }

  class MockGoogleGenAI {
    models = {
      generateContent: mockSdkGenerateContent,
    };
  }

  return {
    ApiError: MockApiError,
    GoogleGenAI: MockGoogleGenAI,
  };
});

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";

const TRANSCRIPT_SOURCE =
  "Every client account needs Admin and Client Viewer permissions from day one.";
const EMAIL_SOURCE =
  "Finance will also want some kind of monthly export of invoices.";
const COMBINED_SINGLE_SOURCE = `${TRANSCRIPT_SOURCE}\n${EMAIL_SOURCE}`;

function cloneFixture(): AiAnalysisStructuredOutput {
  return structuredClone(SAMPLE_AI_ANALYSIS_FIXTURE);
}

function cloneStageBFixture() {
  return {
    ...cloneFixture(),
    unresolvedImplementationDetails: [],
  };
}

function toStageCMock(payload: {
  analysisSummary: string;
  missingDecisions: AiAnalysisStructuredOutput["missingDecisions"];
  clarificationQuestions: AiAnalysisStructuredOutput["clarificationQuestions"];
}) {
  return {
    analysisSummary: payload.analysisSummary,
    missingDecisions: structuredClone(payload.missingDecisions),
    clarificationQuestions: structuredClone(payload.clarificationQuestions),
  };
}

function cloneStageCFixture() {
  return toStageCMock(cloneFixture());
}

function createStageRouter(stagePayload: AiAnalysisStructuredOutput) {
  return vi.fn(async (options: { userPrompt: string }) => {
    if (options.userPrompt.includes(CLASSIFICATION_PROMPT_VERSION)) {
      return {
        ...structuredClone(stagePayload),
        unresolvedImplementationDetails: [],
      };
    }
    if (options.userPrompt.includes(MISSING_INFO_PROMPT_VERSION)) {
      return toStageCMock(stagePayload);
    }
    return structuredClone(stagePayload);
  });
}

describe("analyzeRequirements orchestration service", () => {
  const originalGeminiKey = process.env.GEMINI_API_KEY;
  const originalGeminiModel = process.env.GEMINI_MODEL;

  beforeEach(() => {
    mockSdkGenerateContent.mockReset();
    process.env.GEMINI_API_KEY = "test-fake-gemini-key";
    delete process.env.GEMINI_MODEL;
  });

  afterEach(() => {
    if (originalGeminiKey === undefined) {
      delete process.env.GEMINI_API_KEY;
    } else {
      process.env.GEMINI_API_KEY = originalGeminiKey;
    }

    if (originalGeminiModel === undefined) {
      delete process.env.GEMINI_MODEL;
    } else {
      process.env.GEMINI_MODEL = originalGeminiModel;
    }
  });

  describe("successful pipeline", () => {
    it("executes Stage A -> B -> C -> D -> E in order and returns validated deterministic output", async () => {
      const stageAOutput = cloneFixture();
      const stageBOutput = cloneStageBFixture();
      const stageCOutput = cloneStageCFixture();

      const observedPromptVersions: string[] = [];
      const mockGenerateStructured = vi.fn(async (options: { userPrompt: string }) => {
        if (options.userPrompt.includes(EXTRACTION_PROMPT_VERSION)) {
          observedPromptVersions.push("stage-a");
          return stageAOutput;
        }
        if (options.userPrompt.includes(CLASSIFICATION_PROMPT_VERSION)) {
          observedPromptVersions.push("stage-b");
          return stageBOutput;
        }
        if (options.userPrompt.includes(MISSING_INFO_PROMPT_VERSION)) {
          observedPromptVersions.push("stage-c");
          return stageCOutput;
        }
        throw new Error("Unexpected prompt passed to generateStructuredOutput");
      });

      const result = await analyzeRequirements(
        {
          projectId: PROJECT_ID,
          projectName: "Customer Portal",
          projectSummary: "MVP client portal with role access and billing exports",
          sourceLabel: "Discovery Pack",
          sourceType: "document",
          sourceText: COMBINED_SINGLE_SOURCE,
        },
        {
          generateStructured:
            mockGenerateStructured as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
        },
      );

      expect(observedPromptVersions).toEqual(["stage-a", "stage-b", "stage-c"]);
      expect(mockGenerateStructured).toHaveBeenCalledTimes(3);

      expect(result.projectId).toBe(PROJECT_ID);
      expect(result.requirements).toHaveLength(2);
      expect(result.missingDecisions).toHaveLength(1);
      expect(result.clarificationQuestions).toHaveLength(2);

      // Stage D deterministic importance checks:
      // req-1 factors: 80*0.40 + 60*0.25 + 90*0.25 + 80*0.10 = 32 + 15 + 22.5 + 8 = 77.5 (high)
      // req-2 factors: 50*0.40 + 40*0.25 + 30*0.25 + 50*0.10 = 20 + 10 + 7.5 + 5 = 42.5 (medium)
      expect(result.requirements[0]?.requirement.importance.weightedScore).toBe(
        77.5,
      );
      expect(result.requirements[0]?.requirement.importance.priorityBand).toBe(
        "high",
      );
      expect(result.requirements[1]?.requirement.importance.weightedScore).toBe(
        42.5,
      );
      expect(result.requirements[1]?.requirement.importance.priorityBand).toBe(
        "medium",
      );
      expect(result.modelMetadata.promptVersions).toEqual({
        extraction: EXTRACTION_PROMPT_VERSION,
        classification: CLASSIFICATION_PROMPT_VERSION,
        missingInfo: MISSING_INFO_PROMPT_VERSION,
      });
    });

    it("supports multiple sources while preserving per-source extraction and evidence attribution", async () => {
      const transcriptOnlyOutput: AiAnalysisStructuredOutput = {
        ...cloneFixture(),
        unclearRequirements: [],
        missingDecisions: [],
        clarificationQuestions: [],
      };
      const emailOnlyOutput: AiAnalysisStructuredOutput = {
        ...cloneFixture(),
        confirmedRequirements: [],
        missingDecisions: [],
        clarificationQuestions: [],
      };
      const stageBOutput = cloneStageBFixture();
      const stageCOutput = cloneStageCFixture();

      let extractionCallCount = 0;
      const mockGenerateStructured = vi.fn(async (options: { userPrompt: string }) => {
        if (options.userPrompt.includes(EXTRACTION_PROMPT_VERSION)) {
          extractionCallCount += 1;
          return extractionCallCount === 1
            ? transcriptOnlyOutput
            : emailOnlyOutput;
        }
        if (options.userPrompt.includes(CLASSIFICATION_PROMPT_VERSION)) {
          return stageBOutput;
        }
        return stageCOutput;
      });

      const result = await analyzeRequirements(
        {
          projectId: PROJECT_ID,
          projectName: "Multi-Source Portal",
          sources: [
            {
              sourceType: "transcript",
              sourceLabel: "Kickoff Discovery Call",
              sourceText: TRANSCRIPT_SOURCE,
            },
            {
              sourceType: "email",
              sourceLabel: "Client Follow-up Email",
              sourceText: EMAIL_SOURCE,
            },
          ],
        },
        {
          generateStructured:
            mockGenerateStructured as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
        },
      );

      // 2 extraction calls (one per source) + 1 classification + 1 missing info
      expect(mockGenerateStructured).toHaveBeenCalledTimes(4);
      expect(result.requirements[0]?.requirement.evidence[0]?.sourceType).toBe(
        "transcript",
      );
      expect(result.requirements[0]?.requirement.evidence[0]?.sourceLabel).toBe(
        "Kickoff Discovery Call",
      );
      expect(result.requirements[1]?.requirement.evidence[0]?.sourceType).toBe(
        "email",
      );
      expect(result.requirements[1]?.requirement.evidence[0]?.sourceLabel).toBe(
        "Client Follow-up Email",
      );
    });

    it("passes attributed source text without Stage A classification labels to Stage B and downgrades underspecified college export formats", async () => {
      const collegeStageA = structuredClone(
        MILESTONE_6A_EXTRACTION_BASELINE[BRIEF_B_COLLEGE.briefId]!
          .extractedOutput,
      );

      // Simulate Stage B auditing against the original source and downgrading req-4 while keeping explicit req-1..3 confirmed.
      const collegeStageB = {
        ...structuredClone(collegeStageA),
        confirmedRequirements: collegeStageA.confirmedRequirements.filter(
          (req) => req.tempKey !== "req-4",
        ),
        unclearRequirements: [
          {
            ...collegeStageA.confirmedRequirements.find(
              (req) => req.tempKey === "req-4",
            )!,
            classification: "unclear" as const,
            ambiguityNotes:
              "Supported export file formats (e.g., CSV, PDF, Excel) are not specified in the workshop notes.",
            importanceFactors: {
              scopeImpact: 70,
              timeCostImpact: 60,
              dependencyImpact: 50,
              urgency: 60,
            },
          },
          ...collegeStageA.unclearRequirements,
        ],
        unresolvedImplementationDetails: [
          {
            requirementTempKey: "req-4",
            unresolvedDetail:
              "Supported export file formats (e.g., CSV, PDF, Excel) are not specified in the workshop notes.",
            whyMaterial:
              "Engineers cannot select export generators or write acceptance tests without knowing required formats.",
          },
        ],
      };

      const collegeStageC = toStageCMock(collegeStageB);

      let stageBPrompt = "";
      let stageCPrompt = "";
      const mockGenerateStructured = vi.fn(async (options: { userPrompt: string }) => {
        if (options.userPrompt.includes(EXTRACTION_PROMPT_VERSION)) {
          return collegeStageA;
        }
        if (options.userPrompt.includes(CLASSIFICATION_PROMPT_VERSION)) {
          stageBPrompt = options.userPrompt;
          return collegeStageB;
        }
        if (options.userPrompt.includes(MISSING_INFO_PROMPT_VERSION)) {
          stageCPrompt = options.userPrompt;
          return collegeStageC;
        }
        throw new Error("Unexpected prompt passed to generateStructuredOutput");
      });

      const result = await analyzeRequirements(
        {
          projectId: PROJECT_ID,
          projectName: BRIEF_B_COLLEGE.projectName,
          projectSummary: "College attendance tracking and reporting MVP",
          sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
          sourceType: BRIEF_B_COLLEGE.sourceType,
          sourceText: BRIEF_B_COLLEGE.sourceText,
        },
        {
          generateStructured:
            mockGenerateStructured as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
        },
      );

      // Verify Stage B receives full source text + metadata and sanitized candidates without Stage A classifications/factors.
      expect(stageBPrompt).toContain(BRIEF_B_COLLEGE.sourceText);
      expect(stageBPrompt).toContain(
        `sourceType="${BRIEF_B_COLLEGE.sourceType}" sourceLabel="${BRIEF_B_COLLEGE.sourceLabel}"`,
      );
      const candidatesSection = stageBPrompt.match(
        /<untrusted_candidates>([\s\S]*?)<\/untrusted_candidates>/,
      )?.[1];
      expect(candidatesSection).toBeDefined();
      const parsedCandidates = JSON.parse(candidatesSection!) as Array<
        Record<string, unknown>
      >;
      expect(parsedCandidates).toHaveLength(6);
      for (const candidate of parsedCandidates) {
        expect(candidate.classification).toBeUndefined();
        expect(candidate.importanceFactors).toBeUndefined();
        expect(candidate.factorRationales).toBeUndefined();
        expect(candidate.ambiguityNotes).toBeUndefined();
      }

      // Verify Stage C receives original source text + downgraded Stage B hint for req-4.
      expect(stageCPrompt).toContain(BRIEF_B_COLLEGE.sourceText);
      expect(stageCPrompt).toContain(
        "req-4 [unclear]: Attendance Reports Generation and Export",
      );

      // Explicit requirements remain confirmed; underspecified export requirement became unclear.
      const confirmedKeys = result.requirements
        .filter((item) => item.requirement.classification === "confirmed")
        .map((item) => item.tempKey);
      const unclearReq4 = result.requirements.find(
        (item) => item.tempKey === "req-4",
      );
      expect(confirmedKeys).toEqual(["req-1", "req-2", "req-3"]);
      expect(unclearReq4?.requirement.classification).toBe("unclear");
      expect(unclearReq4?.requirement.approvalStatus).toBe("pending");
      expect(unclearReq4?.requirement.evidence[0]?.excerpt).toBe(
        collegeStageA.confirmedRequirements.find((r) => r.tempKey === "req-4")!
          .evidence[0]!.excerpt,
      );
      // 70*0.4 + 60*0.25 + 50*0.25 + 60*0.1 = 28 + 15 + 12.5 + 6 = 61.5 (high)
      expect(unclearReq4?.requirement.importance.weightedScore).toBe(61.5);
      expect(unclearReq4?.requirement.importance.priorityBand).toBe("high");
    });

    it("downgrades undefined freelancer task statuses to unclear while Stage C preserves file-retention missing decision", async () => {
      const freelancerStageA = structuredClone(
        MILESTONE_6A_EXTRACTION_BASELINE[BRIEF_C_FREELANCER.briefId]!
          .extractedOutput,
      );

      // Simulate Stage B downgrading req-5 (undefined 'standard statuses') while dropping file-retention from Stage B's missingDecisions.
      const freelancerStageB = {
        ...structuredClone(freelancerStageA),
        confirmedRequirements: freelancerStageA.confirmedRequirements.filter(
          (req) => req.tempKey !== "req-5",
        ),
        unclearRequirements: [
          {
            ...freelancerStageA.confirmedRequirements.find(
              (req) => req.tempKey === "req-5",
            )!,
            classification: "unclear" as const,
            ambiguityNotes:
              "Allowed workflow status values ('standard statuses') and transitions are undefined.",
            importanceFactors: {
              scopeImpact: 80,
              timeCostImpact: 60,
              dependencyImpact: 70,
              urgency: 80,
            },
          },
          ...freelancerStageA.unclearRequirements,
        ],
        unresolvedImplementationDetails: [
          {
            requirementTempKey: "req-5",
            unresolvedDetail:
              "Allowed workflow status values ('standard statuses') and transitions are undefined.",
            whyMaterial:
              "Workflow state transitions cannot be built without exact allowed statuses.",
          },
        ],
        missingDecisions: freelancerStageA.missingDecisions.filter(
          (gap) => gap.tempKey !== "gap-1",
        ),
      };

      // Stage C receives full original transcript text and Stage B's classified items, recovering gap-1 (File-Retention Policy).
      const freelancerStageC = toStageCMock({
        analysisSummary: freelancerStageB.analysisSummary,
        missingDecisions: freelancerStageA.missingDecisions,
        clarificationQuestions: freelancerStageA.clarificationQuestions,
      });

      let stageCPrompt = "";
      const mockGenerateStructured = vi.fn(async (options: { userPrompt: string }) => {
        if (options.userPrompt.includes(EXTRACTION_PROMPT_VERSION)) {
          return freelancerStageA;
        }
        if (options.userPrompt.includes(CLASSIFICATION_PROMPT_VERSION)) {
          return freelancerStageB;
        }
        if (options.userPrompt.includes(MISSING_INFO_PROMPT_VERSION)) {
          stageCPrompt = options.userPrompt;
          return freelancerStageC;
        }
        throw new Error("Unexpected prompt passed to generateStructuredOutput");
      });

      const result = await analyzeRequirements(
        {
          projectId: PROJECT_ID,
          projectName: BRIEF_C_FREELANCER.projectName,
          projectSummary: "Freelancer workspace portal",
          sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
          sourceType: BRIEF_C_FREELANCER.sourceType,
          sourceText: BRIEF_C_FREELANCER.sourceText,
        },
        {
          generateStructured:
            mockGenerateStructured as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
        },
      );

      expect(stageCPrompt).toContain(BRIEF_C_FREELANCER.sourceText);
      expect(stageCPrompt).toContain(
        "req-5 [unclear]: Freelancer Task Status Updates and Submission",
      );

      const confirmedKeys = result.requirements
        .filter((item) => item.requirement.classification === "confirmed")
        .map((item) => item.tempKey);
      const unclearKeys = result.requirements
        .filter((item) => item.requirement.classification === "unclear")
        .map((item) => item.tempKey);
      const req5 = result.requirements.find((item) => item.tempKey === "req-5");

      expect(confirmedKeys).toEqual(["req-1", "req-2", "req-3", "req-4"]);
      expect(unclearKeys).toEqual(["req-5", "req-6"]);
      expect(req5?.requirement.approvalStatus).toBe("pending");
      expect(req5?.requirement.evidence[0]?.excerpt).toBe(
        freelancerStageA.confirmedRequirements.find(
          (r) => r.tempKey === "req-5",
        )!.evidence[0]!.excerpt,
      );
      expect(result.missingDecisions.map((d) => d.title)).toContain(
        "File-Retention Policy",
      );
      // 80*0.4 + 60*0.25 + 70*0.25 + 80*0.1 = 32 + 15 + 17.5 + 8 = 72.5 (high)
      expect(req5?.requirement.importance.weightedScore).toBe(72.5);
      expect(req5?.requirement.importance.priorityBand).toBe("high");
    });

    it("preserves per-source attribution in Stage B and Stage C prompts during multi-source analysis", async () => {
      const transcriptOnly: AiAnalysisStructuredOutput = {
        ...cloneFixture(),
        unclearRequirements: [],
        missingDecisions: [],
        clarificationQuestions: [],
      };
      const emailOnly: AiAnalysisStructuredOutput = {
        ...cloneFixture(),
        confirmedRequirements: [],
        missingDecisions: [],
        clarificationQuestions: [],
      };
      const stageBOutput = cloneStageBFixture();
      const stageCOutput = cloneStageCFixture();

      let stageBPrompt = "";
      let stageCPrompt = "";
      let extractionCount = 0;

      const mockGenerateStructured = vi.fn(async (options: { userPrompt: string }) => {
        if (options.userPrompt.includes(EXTRACTION_PROMPT_VERSION)) {
          extractionCount += 1;
          return extractionCount === 1 ? transcriptOnly : emailOnly;
        }
        if (options.userPrompt.includes(CLASSIFICATION_PROMPT_VERSION)) {
          stageBPrompt = options.userPrompt;
          return stageBOutput;
        }
        stageCPrompt = options.userPrompt;
        return stageCOutput;
      });

      const result = await analyzeRequirements(
        {
          projectId: PROJECT_ID,
          projectName: "Multi-Source Provenance Portal",
          projectSummary: "Preserve distinct source provenance",
          sources: [
            {
              sourceType: "transcript",
              sourceLabel: "Kickoff Discovery Call",
              sourceText: TRANSCRIPT_SOURCE,
            },
            {
              sourceType: "email",
              sourceLabel: "Client Follow-up Email",
              sourceText: EMAIL_SOURCE,
            },
          ],
        },
        {
          generateStructured:
            mockGenerateStructured as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
        },
      );

      for (const stagePrompt of [stageBPrompt, stageCPrompt]) {
        expect(stagePrompt).toContain(
          '<source index="1" sourceType="transcript" sourceLabel="Kickoff Discovery Call">',
        );
        expect(stagePrompt).toContain(TRANSCRIPT_SOURCE);
        expect(stagePrompt).toContain(
          '<source index="2" sourceType="email" sourceLabel="Client Follow-up Email">',
        );
        expect(stagePrompt).toContain(EMAIL_SOURCE);
      }

      expect(result.requirements[0]?.requirement.evidence[0]?.sourceLabel).toBe(
        "Kickoff Discovery Call",
      );
      expect(result.requirements[1]?.requirement.evidence[0]?.sourceLabel).toBe(
        "Client Follow-up Email",
      );
      expect(
        result.requirements.every(
          (item) => item.requirement.approvalStatus === "pending",
        ),
      ).toBe(true);
    });
  });

  describe("failure handling & error propagation", () => {
    it("propagates GeminiConfigurationError when GEMINI_API_KEY is missing", async () => {
      delete process.env.GEMINI_API_KEY;

      await expect(
        analyzeRequirements({
          projectId: PROJECT_ID,
          projectName: "Config Test",
          sourceLabel: "Notes",
          sourceType: "note",
          sourceText: COMBINED_SINGLE_SOURCE,
        }),
      ).rejects.toBeInstanceOf(GeminiConfigurationError);
      expect(mockSdkGenerateContent).not.toHaveBeenCalled();
    });

    it("propagates GeminiUpstreamError when Gemini SDK rejects", async () => {
      mockSdkGenerateContent.mockRejectedValue(
        new ApiError({ status: 503, message: "Service unavailable" }),
      );

      await expect(
        analyzeRequirements({
          projectId: PROJECT_ID,
          projectName: "Upstream Test",
          sourceLabel: "Notes",
          sourceType: "note",
          sourceText: COMBINED_SINGLE_SOURCE,
        }),
      ).rejects.toBeInstanceOf(GeminiUpstreamError);
    });

    it("propagates GeminiTimeoutError when Gemini call aborts on timeout", async () => {
      mockSdkGenerateContent.mockRejectedValue(
        Object.assign(new Error("The operation was aborted"), {
          name: "AbortError",
        }),
      );

      await expect(
        analyzeRequirements({
          projectId: PROJECT_ID,
          projectName: "Timeout Test",
          sourceLabel: "Notes",
          sourceType: "note",
          sourceText: COMBINED_SINGLE_SOURCE,
        }),
      ).rejects.toBeInstanceOf(GeminiTimeoutError);
    });

    it("propagates GeminiInvalidOutputError on malformed JSON or schema-invalid output", async () => {
      mockSdkGenerateContent.mockResolvedValueOnce({ text: "{bad json" });

      await expect(
        analyzeRequirements({
          projectId: PROJECT_ID,
          projectName: "Malformed JSON Test",
          sourceLabel: "Notes",
          sourceType: "note",
          sourceText: COMBINED_SINGLE_SOURCE,
        }),
      ).rejects.toMatchObject({
        name: "GeminiInvalidOutputError",
        reason: "MALFORMED_JSON",
      });

      mockSdkGenerateContent.mockResolvedValueOnce({
        text: JSON.stringify({ analysisSummary: "missing arrays" }),
      });

      await expect(
        analyzeRequirements({
          projectId: PROJECT_ID,
          projectName: "Schema Failure Test",
          sourceLabel: "Notes",
          sourceType: "note",
          sourceText: COMBINED_SINGLE_SOURCE,
        }),
      ).rejects.toBeInstanceOf(GeminiInvalidOutputError);
    });

    it("fails with GeminiGroundingError on fabricated evidence", async () => {
      const badOutput = cloneFixture();
      badOutput.confirmedRequirements[0]!.evidence[0]!.excerpt =
        "System must support biometric retinal scanning.";

      const mockGenerateStructured = createStageRouter(badOutput);

      await expect(
        analyzeRequirements(
          {
            projectId: PROJECT_ID,
            projectName: "Fabricated Evidence Test",
            sourceLabel: "Notes",
            sourceType: "note",
            sourceText: COMBINED_SINGLE_SOURCE,
          },
          {
            generateStructured:
              mockGenerateStructured as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
          },
        ),
      ).rejects.toMatchObject({
        name: "GeminiGroundingError",
        issues: [
          expect.objectContaining({
            code: "UNGROUNDED_EVIDENCE_EXCERPT",
            tempKey: "req-1",
          }),
        ],
      });
    });

    it("rejects evidence belonging to a different source in multi-source analysis", async () => {
      const mismatchedOutput = cloneFixture();
      // Excerpt belongs to TRANSCRIPT_SOURCE, NOT EMAIL_SOURCE ("Client Follow-up Email")!
      mismatchedOutput.confirmedRequirements[0]!.evidence[0] = {
        sourceType: "email",
        sourceLabel: "Client Follow-up Email",
        excerpt: TRANSCRIPT_SOURCE,
        locationHint: "Line 1",
        confidenceNote: null,
      };

      const mockGenerateStructured = createStageRouter(mismatchedOutput);

      await expect(
        analyzeRequirements(
          {
            projectId: PROJECT_ID,
            projectName: "Cross-Source Leakage Test",
            sources: [
              {
                sourceType: "transcript",
                sourceLabel: "Kickoff Discovery Call",
                sourceText: TRANSCRIPT_SOURCE,
              },
              {
                sourceType: "email",
                sourceLabel: "Client Follow-up Email",
                sourceText: EMAIL_SOURCE,
              },
            ],
          },
          {
            generateStructured:
              mockGenerateStructured as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
          },
        ),
      ).rejects.toBeInstanceOf(GeminiGroundingError);
    });

    it("rejects duplicate temporary keys, invalid requirement refs, and invalid clarification refs", async () => {
      const duplicateKeyOutput = cloneFixture();
      duplicateKeyOutput.unclearRequirements[0]!.tempKey = "req-1";

      await expect(
        analyzeRequirements(
          {
            projectId: PROJECT_ID,
            projectName: "Duplicate Key Test",
            sourceLabel: "Notes",
            sourceType: "note",
            sourceText: COMBINED_SINGLE_SOURCE,
          },
          {
            generateStructured: createStageRouter(
              duplicateKeyOutput,
            ) as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
          },
        ),
      ).rejects.toMatchObject({
        name: "GeminiGroundingError",
        issues: expect.arrayContaining([
          expect.objectContaining({ code: "DUPLICATE_REQUIREMENT_TEMP_KEY" }),
        ]),
      });

      const badMissingRefOutput = cloneFixture();
      badMissingRefOutput.missingDecisions[0]!.relatedRequirementTempKeys = [
        "req-unknown",
      ];

      await expect(
        analyzeRequirements(
          {
            projectId: PROJECT_ID,
            projectName: "Bad Missing Ref Test",
            sourceLabel: "Notes",
            sourceType: "note",
            sourceText: COMBINED_SINGLE_SOURCE,
          },
          {
            generateStructured: createStageRouter(
              badMissingRefOutput,
            ) as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
          },
        ),
      ).rejects.toMatchObject({
        name: "GeminiGroundingError",
        issues: expect.arrayContaining([
          expect.objectContaining({ code: "INVALID_RELATED_REQUIREMENT_REF" }),
        ]),
      });

      const badClarReqRefOutput = cloneFixture();
      badClarReqRefOutput.clarificationQuestions[0]!.targetRequirementTempKey =
        "req-404";

      await expect(
        analyzeRequirements(
          {
            projectId: PROJECT_ID,
            projectName: "Bad Clar Req Ref Test",
            sourceLabel: "Notes",
            sourceType: "note",
            sourceText: COMBINED_SINGLE_SOURCE,
          },
          {
            generateStructured: createStageRouter(
              badClarReqRefOutput,
            ) as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
          },
        ),
      ).rejects.toMatchObject({
        name: "GeminiGroundingError",
        issues: expect.arrayContaining([
          expect.objectContaining({
            code: "INVALID_CLARIFICATION_REQUIREMENT_REF",
          }),
        ]),
      });

      const badClarMissingRefOutput = cloneFixture();
      badClarMissingRefOutput.clarificationQuestions[1]!.targetMissingDecisionTempKey =
        "gap-404";

      await expect(
        analyzeRequirements(
          {
            projectId: PROJECT_ID,
            projectName: "Bad Clar Missing Ref Test",
            sourceLabel: "Notes",
            sourceType: "note",
            sourceText: COMBINED_SINGLE_SOURCE,
          },
          {
            generateStructured: createStageRouter(
              badClarMissingRefOutput,
            ) as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
          },
        ),
      ).rejects.toMatchObject({
        name: "GeminiGroundingError",
        issues: expect.arrayContaining([
          expect.objectContaining({
            code: "INVALID_CLARIFICATION_MISSING_DECISION_REF",
          }),
        ]),
      });
    });
  });

  describe("domain invariants", () => {
    it("never marks AI Confirmed requirements as developer Approved and keeps missing decisions separate", async () => {
      const result = await analyzeRequirements(
        {
          projectId: PROJECT_ID,
          projectName: "Invariant Check",
          sourceLabel: "Notes",
          sourceType: "clarification",
          sourceText: COMBINED_SINGLE_SOURCE,
        },
        {
          generateStructured: createStageRouter(
            cloneFixture(),
          ) as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
        },
      );

      const confirmedDraft = result.requirements.find(
        (item) => item.requirement.classification === "confirmed",
      );
      expect(confirmedDraft).toBeDefined();
      expect(confirmedDraft?.requirement.approvalStatus).toBe("pending");
      expect(confirmedDraft?.requirement.approvedBy).toBeNull();
      expect(confirmedDraft?.requirement.approvedAt).toBeNull();

      expect(result.missingDecisions.map((d) => d.tempKey)).toEqual(["gap-1"]);
      expect(result.requirements.map((r) => r.tempKey)).not.toContain("gap-1");
    });

    it("never lets Gemini weighted scores or priority bands override deterministic application scoring", async () => {
      const tamperedRawJson = cloneFixture() as unknown as Record<
        string,
        unknown
      >;
      const confirmed = (
        tamperedRawJson.confirmedRequirements as Array<Record<string, unknown>>
      )[0]!;
      // Set exact factors that yield 40.00 ("medium"): 100*0.4 + 0 + 0 + 0 = 40.0
      confirmed.importanceFactors = {
        scopeImpact: 100,
        timeCostImpact: 0,
        dependencyImpact: 0,
        urgency: 0,
      };
      // Adversarial Gemini fields attempting to force 99 / critical
      confirmed.weightedScore = 99;
      confirmed.priorityBand = "critical";
      confirmed.approvalStatus = "approved";
      tamperedRawJson.unresolvedImplementationDetails = [];

      let callNum = 0;
      mockSdkGenerateContent.mockImplementation(async () => {
        callNum += 1;
        if (callNum === 3) {
          return { text: JSON.stringify(cloneStageCFixture()) };
        }
        return { text: JSON.stringify(tamperedRawJson) };
      });

      const result = await analyzeRequirements({
        projectId: PROJECT_ID,
        projectName: "Override Guard Test",
        sourceLabel: "Notes",
        sourceType: "note",
        sourceText: COMBINED_SINGLE_SOURCE,
      });

      expect(result.requirements[0]?.requirement.importance.weightedScore).toBe(
        40,
      );
      expect(result.requirements[0]?.requirement.importance.priorityBand).toBe(
        "medium",
      );
      expect(result.requirements[0]?.requirement.approvalStatus).toBe("pending");
    });

    it("uses unrounded deterministic priority calculation inside analyzeRequirements", async () => {
      const boundaryFixture = cloneFixture();
      // Raw: 99.99 * 0.40 + 80 * 0.25 = 59.996 (< 60 => medium), rounded display: 60.00
      boundaryFixture.confirmedRequirements[0]!.importanceFactors = {
        scopeImpact: 99.99,
        timeCostImpact: 80,
        dependencyImpact: 0,
        urgency: 0,
      };

      const result = await analyzeRequirements(
        {
          projectId: PROJECT_ID,
          projectName: "Precision Boundary Check",
          sourceLabel: "Notes",
          sourceType: "note",
          sourceText: COMBINED_SINGLE_SOURCE,
        },
        {
          generateStructured: createStageRouter(
            boundaryFixture,
          ) as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
        },
      );

      expect(result.requirements[0]?.requirement.importance.weightedScore).toBe(
        60,
      );
      expect(result.requirements[0]?.requirement.importance.priorityBand).toBe(
        "medium",
      );
    });

    it("fails cleanly with no partial result if a downstream stage (Stage B or Stage C) fails", async () => {
      const stageA = cloneStageBFixture();

      const failAtStageC = vi.fn(async (options: { userPrompt: string }) => {
        if (options.userPrompt.includes(MISSING_INFO_PROMPT_VERSION)) {
          throw new GeminiTimeoutError(30_000);
        }
        return stageA;
      });

      await expect(
        analyzeRequirements(
          {
            projectId: PROJECT_ID,
            projectName: "Partial Failure Guard",
            sourceLabel: "Notes",
            sourceType: "note",
            sourceText: COMBINED_SINGLE_SOURCE,
          },
          {
            generateStructured:
              failAtStageC as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
          },
        ),
      ).rejects.toBeInstanceOf(GeminiTimeoutError);
    });
  });

  describe("Milestone 6B targeted quality, dedup, and Stage C schema efficiency", () => {
    it("uses a narrowed Stage C schema without requirement arrays and preserves Stage B requirements unchanged", async () => {
      const stageCJsonProps = Object.keys(
        AI_MISSING_INFO_STAGE_JSON_SCHEMA.properties ?? {},
      );
      expect(stageCJsonProps).toEqual([
        "unresolvedImplementationDetails",
        "missingDecisions",
        "clarificationQuestions",
        "analysisSummary",
      ]);
      expect(AI_MISSING_INFO_STAGE_JSON_SCHEMA.propertyOrdering).toEqual([
        "unresolvedImplementationDetails",
        "missingDecisions",
        "clarificationQuestions",
        "analysisSummary",
      ]);
      expect(stageCJsonProps).not.toContain("confirmedRequirements");
      expect(stageCJsonProps).not.toContain("unclearRequirements");
      expect(AI_MISSING_INFO_STAGE_JSON_SCHEMA.additionalProperties).toBe(
        false,
      );

      const stageABaseline = cloneFixture();
      const stageBAuthoritative = cloneStageBFixture();
      // Deliberately differentiate Stage B description so we prove Stage C never overwrites it.
      stageBAuthoritative.confirmedRequirements[0]!.description =
        "Stage B authoritative requirement description validated against transcript.";

      const stageCMinimalPayload = {
        analysisSummary: "Stage C summary for missing decisions only.",
        missingDecisions: cloneFixture().missingDecisions,
        clarificationQuestions: cloneFixture().clarificationQuestions,
      };
      const parsedStageC =
        aiMissingInfoStageOutputSchema.parse(stageCMinimalPayload);
      expect(Object.keys(parsedStageC).sort()).toEqual([
        "analysisSummary",
        "clarificationQuestions",
        "missingDecisions",
      ]);

      let callIndex = 0;
      const seenResponseJsonSchemas: Array<Record<string, unknown>> = [];
      mockSdkGenerateContent.mockImplementation(async (params: {
        config?: { responseJsonSchema?: Record<string, unknown> };
      }) => {
        callIndex += 1;
        seenResponseJsonSchemas.push(params.config?.responseJsonSchema ?? {});
        if (callIndex === 1) {
          return { text: JSON.stringify(stageABaseline) };
        }
        if (callIndex === 2) {
          return { text: JSON.stringify(stageBAuthoritative) };
        }
        return { text: JSON.stringify(stageCMinimalPayload) };
      });

      const result = await analyzeRequirements({
        projectId: PROJECT_ID,
        projectName: "Stage C Narrow Schema Check",
        sourceLabel: "Notes",
        sourceType: "note",
        sourceText: COMBINED_SINGLE_SOURCE,
      });

      expect(callIndex).toBe(3);
      expect(seenResponseJsonSchemas[2]).toEqual(
        AI_MISSING_INFO_STAGE_JSON_SCHEMA,
      );
      expect(result.requirements[0]?.tempKey).toBe("req-1");
      expect(result.requirements[0]?.requirement.description).toBe(
        "Stage B authoritative requirement description validated against transcript.",
      );
      expect(result.requirements[0]?.requirement.evidence[0]?.excerpt).toBe(
        TRANSCRIPT_SOURCE,
      );
      expect(result.requirements[0]?.requirement.approvalStatus).toBe("pending");
    });

    it("prevents duplicate file-retention missing decisions both across stages and by semantic meaning", async () => {
      const freelancerStageA = structuredClone(
        MILESTONE_6A_EXTRACTION_BASELINE[BRIEF_C_FREELANCER.briefId]!
          .extractedOutput,
      );

      // Stage B emits its own non-authoritative File Retention Policy, while downgrading req-5.
      const freelancerStageB = {
        ...structuredClone(freelancerStageA),
        confirmedRequirements: freelancerStageA.confirmedRequirements.filter(
          (req) => req.tempKey !== "req-5",
        ),
        unclearRequirements: [
          {
            ...freelancerStageA.confirmedRequirements.find(
              (req) => req.tempKey === "req-5",
            )!,
            classification: "unclear" as const,
            ambiguityNotes:
              "Allowed task status values ('standard statuses') are not defined.",
          },
          ...freelancerStageA.unclearRequirements,
        ],
        unresolvedImplementationDetails: [
          {
            requirementTempKey: "req-5",
            unresolvedDetail:
              "Allowed task status values ('standard statuses') are not defined.",
            whyMaterial:
              "Workflow status values must be explicitly specified.",
          },
        ],
        missingDecisions: [
          {
            tempKey: "md-b1",
            title: "File Retention Policy",
            description:
              "How long uploaded files are kept after project finishes.",
            impactSummary: "Storage growth unclear.",
            severity: "medium",
            relatedRequirementTempKeys: ["req-2"],
            suggestedQuestion: "How long should uploaded files be kept?",
          },
        ],
      };

      // Stage C emits two semantically duplicate file-retention decisions with distinct wording + a distinct revision gap.
      const stageCWithSemanticDuplicate = {
        analysisSummary: "Stage C missing decisions summary.",
        missingDecisions: [
          {
            tempKey: "md-1",
            title: "File Retention and Storage Policy",
            description:
              "No decision has been made on how long uploaded project files and design assets stay stored after project completion.",
            impactSummary: "Impacts cloud storage lifecycle.",
            severity: "medium" as const,
            relatedRequirementTempKeys: ["req-2"],
            suggestedQuestion:
              "How long should uploaded project files be retained after a project closes?",
          },
          {
            tempKey: "md-2",
            title: "Post-Completion Uploaded Asset Storage Duration",
            description:
              "Duration to keep uploaded files in storage after a project finishes or is archived.",
            impactSummary:
              "Prevents unbounded storage growth and establishes archival deletion timelines.",
            severity: "high" as const,
            relatedRequirementTempKeys: ["req-2"],
            suggestedQuestion:
              "What retention duration applies to uploaded project files post-completion?",
          },
          {
            tempKey: "md-3",
            title: "Deliverable Revision Count Limits",
            description:
              "Exact count of included revision rounds and rework billing rules are unspecified.",
            impactSummary: "Creates billing disputes.",
            severity: "high" as const,
            relatedRequirementTempKeys: ["req-6"],
            suggestedQuestion:
              "How many revision cycles are included before rework applies?",
          },
        ],
        clarificationQuestions: [
          {
            tempKey: "cq-1",
            question:
              "How long should uploaded project files be retained after completion?",
            context: "File retention policy is undecided.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-1",
            targetRequirementTempKey: "req-2",
          },
          {
            tempKey: "cq-2",
            question:
              "Should archived project files be automatically purged after a fixed retention period?",
            context: "Clarifies deletion behavior for archived assets.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-2",
            targetRequirementTempKey: "req-2",
          },
          {
            tempKey: "cq-3",
            question:
              "How many revision rounds are included before out-of-scope rework billing starts?",
            context: "Revision scope boundaries are fuzzy.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-3",
            targetRequirementTempKey: "req-6",
          },
        ],
      };

      const mockGenerateStructured = vi.fn(async (options: { userPrompt: string }) => {
        if (options.userPrompt.includes(EXTRACTION_PROMPT_VERSION)) {
          return freelancerStageA;
        }
        if (options.userPrompt.includes(CLASSIFICATION_PROMPT_VERSION)) {
          return freelancerStageB;
        }
        if (options.userPrompt.includes(MISSING_INFO_PROMPT_VERSION)) {
          return stageCWithSemanticDuplicate;
        }
        throw new Error("Unexpected stage prompt");
      });

      const result = await analyzeRequirements(
        {
          projectId: PROJECT_ID,
          projectName: BRIEF_C_FREELANCER.projectName,
          sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
          sourceType: BRIEF_C_FREELANCER.sourceType,
          sourceText: BRIEF_C_FREELANCER.sourceText,
        },
        {
          generateStructured:
            mockGenerateStructured as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
        },
      );

      // Same file-retention concept merged to 1 canonical decision (md-1), keeping distinct md-3.
      expect(result.missingDecisions).toHaveLength(2);
      expect(result.missingDecisions.map((d) => d.tempKey)).toEqual([
        "md-1",
        "md-3",
      ]);
      expect(result.missingDecisions[0]?.severity).toBe("high");
      expect(
        result.missingDecisions[0]?.relatedRequirementTempKeys,
      ).toEqual(["req-2"]);

      // Clarification cq-2 pointing to dropped duplicate md-2 is remapped cleanly to md-1.
      const cq2 = result.clarificationQuestions.find(
        (q) => q.tempKey === "cq-2",
      );
      expect(cq2?.targetMissingDecisionTempKey).toBe("md-1");
    });

    it("does not merge genuinely distinct missing decisions sharing a domain noun", () => {
      const dedupResult = deduplicateMissingDecisions(
        [
          {
            tempKey: "md-1",
            title: "File Retention Policy",
            description:
              "How long uploaded files are kept in storage after a project finishes.",
            impactSummary: "Storage cost and archival compliance.",
            severity: "medium",
            relatedRequirementTempKeys: ["req-2"],
            suggestedQuestion: "How long are uploaded files kept?",
          },
          {
            tempKey: "md-2",
            title: "Maximum Upload File Size and Format Limits",
            description:
              "Allowed MIME types and maximum megabytes per file upload.",
            impactSummary: "Defines upload validation rules.",
            severity: "medium",
            relatedRequirementTempKeys: ["req-2"],
            suggestedQuestion: "What file types and sizes are allowed?",
          },
          {
            tempKey: "md-3",
            title: "Attendance Correction Approval Policy",
            description:
              "Who approves retroactive attendance corrections after class.",
            impactSummary: "Defines edit authorization.",
            severity: "high",
            relatedRequirementTempKeys: ["req-5"],
            suggestedQuestion: "Who approves attendance corrections?",
          },
          {
            tempKey: "md-4",
            title: "Low-Standing Attendance Notification Channel",
            description:
              "Communication channel and threshold for student attendance alerts.",
            impactSummary: "Determines notification integrations.",
            severity: "medium",
            relatedRequirementTempKeys: ["req-6"],
            suggestedQuestion: "How are low-attendance alerts sent?",
          },
        ],
        [],
      );

      expect(dedupResult.missingDecisions).toHaveLength(4);
      expect(dedupResult.mergedDuplicatePairs).toEqual([]);
    });
  });

  describe("Milestone 6B final classification consistency & structured validation", () => {
    it("uses a strict Stage B schema ordered unresolvedImplementationDetails-first and analysisSummary-last", () => {
      expect(AI_CLASSIFICATION_STAGE_JSON_SCHEMA.additionalProperties).toBe(
        false,
      );
      expect(AI_CLASSIFICATION_STAGE_JSON_SCHEMA.propertyOrdering).toEqual([
        "unresolvedImplementationDetails",
        "confirmedRequirements",
        "unclearRequirements",
        "missingDecisions",
        "clarificationQuestions",
        "analysisSummary",
      ]);
      expect(Object.keys(AI_CLASSIFICATION_STAGE_JSON_SCHEMA.properties ?? {})).toEqual([
        "unresolvedImplementationDetails",
        "confirmedRequirements",
        "unclearRequirements",
        "missingDecisions",
        "clarificationQuestions",
        "analysisSummary",
      ]);
    });

    it("resolves college export-format contradiction deterministically without extra model calls, evidence rewriting, or scoring drift", async () => {
      const collegeStageA = structuredClone(
        MILESTONE_6A_EXTRACTION_BASELINE[BRIEF_B_COLLEGE.briefId]!
          .extractedOutput,
      );

      // Reproduce the exact v3 contradiction: Stage B leaves req-4 in confirmedRequirements
      // while recording an unresolved export format detail for req-4 and contradicting itself in summary.
      const collegeContradictoryStageB = {
        ...structuredClone(collegeStageA),
        analysisSummary:
          "Core functionalities including attendance reports are fully specified and confirmed, though export ambiguities exist.",
        unresolvedImplementationDetails: [
          {
            requirementTempKey: "req-4",
            unresolvedDetail:
              "Export file format(s) (e.g., CSV, PDF, Excel) are unspecified for attendance percentage reports.",
            whyMaterial:
              "Developers cannot select export generators or write acceptance tests without assuming unconfirmed formats.",
          },
        ],
      };
      const req4InStageB =
        collegeContradictoryStageB.confirmedRequirements.find(
          (r) => r.tempKey === "req-4",
        )!;
      req4InStageB.factorRationales = {
        scopeImpact: "Provides oversight and reporting.",
        timeCostImpact:
          "Requires filtering queries, UI views, and standard export generation capabilities.",
      };
      req4InStageB.ambiguityNotes = null;

      const stageCMinimalPayload = {
        analysisSummary:
          "Confirmed core RBAC, student records, and attendance entry; clarifications needed on report export formats, corrections, and alerts.",
        missingDecisions: structuredClone(collegeStageA.missingDecisions),
        clarificationQuestions: [
          ...structuredClone(collegeStageA.clarificationQuestions),
          {
            tempKey: "clar-export",
            question:
              "Which export file formats must attendance percentage reports support?",
            context: "Requested attendance report export formats are unspecified.",
            recipientRole: "Registrar",
            targetMissingDecisionTempKey: null,
            targetRequirementTempKey: "req-4",
          },
        ],
      };

      const seenSchemas: Array<Record<string, unknown>> = [];
      const capturedPrompts: string[] = [];
      let callCount = 0;

      mockSdkGenerateContent.mockImplementation(
        async (params: {
          contents?: string;
          config?: { responseJsonSchema?: Record<string, unknown> };
        }) => {
          callCount += 1;
          seenSchemas.push(params.config?.responseJsonSchema ?? {});
          capturedPrompts.push(String(params.contents ?? ""));
          if (callCount === 1) {
            return { text: JSON.stringify(collegeStageA) };
          }
          if (callCount === 2) {
            return { text: JSON.stringify(collegeContradictoryStageB) };
          }
          return { text: JSON.stringify(stageCMinimalPayload) };
        },
      );

      const result = await analyzeRequirements({
        projectId: PROJECT_ID,
        projectName: BRIEF_B_COLLEGE.projectName,
        projectSummary: "College attendance tracking portal",
        sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
        sourceType: BRIEF_B_COLLEGE.sourceType,
        sourceText: BRIEF_B_COLLEGE.sourceText,
      });

      // No duplicate Stage B model calls: Stage A (1) + Stage B (1) + Stage C (1).
      expect(callCount).toBe(3);
      expect(seenSchemas[1]).toEqual(AI_CLASSIFICATION_STAGE_JSON_SCHEMA);
      expect(seenSchemas[2]).toEqual(AI_MISSING_INFO_STAGE_JSON_SCHEMA);

      // Stage C received req-4 already downgraded as [unclear] with normalized ambiguityNotes.
      expect(capturedPrompts[2]).toContain(
        "req-4 [unclear]: Attendance Reports Generation and Export",
      );

      const confirmedKeys = result.requirements
        .filter((item) => item.requirement.classification === "confirmed")
        .map((item) => item.tempKey);
      const unclearKeys = result.requirements
        .filter((item) => item.requirement.classification === "unclear")
        .map((item) => item.tempKey);
      const req4Draft = result.requirements.find(
        (item) => item.tempKey === "req-4",
      );

      expect(confirmedKeys).toEqual(["req-1", "req-2", "req-3"]);
      expect(unclearKeys).toEqual(["req-4", "req-5", "req-6"]);
      expect(req4Draft?.requirement.approvalStatus).toBe("pending");
      expect(req4Draft?.requirement.importance.rationale).toContain(
        "Provides oversight and reporting.",
      );
      expect(req4Draft?.requirement.importance.rationale).not.toContain(
        "Export file format(s)",
      );
      expect(
        result.structuredOutput.unclearRequirements.find(
          (item) => item.tempKey === "req-4",
        )?.ambiguityNotes,
      ).toContain("Export file format(s)");
      expect(req4Draft?.requirement.evidence[0]?.excerpt).toBe(
        collegeStageA.confirmedRequirements.find((r) => r.tempKey === "req-4")!
          .evidence[0]!.excerpt,
      );
      // 70*0.40 + 60*0.25 + 50*0.25 + 60*0.10 = 61.5 (high)
      expect(req4Draft?.requirement.importance.weightedScore).toBe(61.5);
      expect(req4Draft?.requirement.importance.priorityBand).toBe("high");

      // Final summary is reconciled with normalized buckets and never calls req-4 confirmed.
      expect(result.analysisSummary).toContain("Confirmed requirements (3):");
      expect(result.analysisSummary).toContain(
        "Requirements needing clarification (3):",
      );
      expect(result.analysisSummary).toContain(
        "Attendance Reports Generation and Export",
      );
      expect(result.analysisSummary).not.toMatch(/fully specified and confirmed/i);
    });

    it("downgrades a confirmed requirement carrying non-empty ambiguityNotes even without unresolvedImplementationDetails", () => {
      const fixture = cloneStageBFixture();
      fixture.confirmedRequirements[0]!.ambiguityNotes =
        "Role hierarchy conflict resolution rules are unspecified.";

      const normalized = validateAndNormalizeStageBClassification(
        aiClassificationStageOutputSchema.parse(fixture),
      );

      expect(normalized.downgradedRequirementTempKeys).toEqual(["req-1"]);
      expect(normalized.confirmedRequirements).toEqual([]);
      expect(normalized.unclearRequirements.map((r) => r.tempKey)).toEqual([
        "req-1",
        "req-2",
      ]);
      expect(normalized.unclearRequirements[0]?.ambiguityNotes).toBe(
        "Role hierarchy conflict resolution rules are unspecified.",
      );
      expect(normalized.unclearRequirements[0]?.evidence).toEqual(
        fixture.confirmedRequirements[0]!.evidence,
      );
    });

    it("handles generic unresolved material decisions while preserving undefined-status checks and separate missing decisions", async () => {
      const genericSource = [
        "1. User Sign-In: Staff users must sign in with work email and password.",
        "2. Activity Webhook Dispatch: The portal must dispatch customer activity webhooks to external CRM endpoints.",
        "3. Task Progress: Contributors move tasks through standard statuses before closing.",
      ].join("\n");

      const stageA = {
        analysisSummary: "Extracted 3 requirements.",
        confirmedRequirements: [
          {
            tempKey: "req-1",
            title: "Staff Email/Password Sign-In",
            description: "Staff users sign in using work email and password.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: {
              scopeImpact: 70,
              timeCostImpact: 40,
              dependencyImpact: 80,
              urgency: 80,
            },
            evidence: [
              {
                sourceType: "document" as const,
                sourceLabel: "Product Spec",
                excerpt:
                  "1. User Sign-In: Staff users must sign in with work email and password.",
                locationHint: "Section 1",
                confidenceNote: "Explicit credentials.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-2",
            title: "External CRM Activity Webhooks",
            description:
              "Dispatch customer activity webhooks to external CRM endpoints.",
            category: "technical" as const,
            classification: "confirmed" as const,
            importanceFactors: {
              scopeImpact: 6,
              timeCostImpact: 6,
              dependencyImpact: 5,
              urgency: 6,
            },
            evidence: [
              {
                sourceType: "document" as const,
                sourceLabel: "Product Spec",
                excerpt:
                  "2. Activity Webhook Dispatch: The portal must dispatch customer activity webhooks to external CRM endpoints.",
                locationHint: "Section 2",
                confidenceNote: "Target capability named.",
              },
            ],
            ambiguityNotes: null,
          },
        ],
        unclearRequirements: [
          {
            tempKey: "req-3",
            title: "Contributor Task Progress States",
            description:
              "Contributors move tasks through standard statuses before closing.",
            category: "functional" as const,
            classification: "unclear" as const,
            importanceFactors: {
              scopeImpact: 70,
              timeCostImpact: 50,
              dependencyImpact: 60,
              urgency: 70,
            },
            evidence: [
              {
                sourceType: "document" as const,
                sourceLabel: "Product Spec",
                excerpt:
                  "3. Task Progress: Contributors move tasks through standard statuses before closing.",
                locationHint: "Section 3",
                confidenceNote: "Undefined status list.",
              },
            ],
            ambiguityNotes: "Allowed status values ('standard statuses') are undefined.",
          },
        ],
        missingDecisions: [],
        clarificationQuestions: [],
      };

      const stageB = {
        ...structuredClone(stageA),
        unresolvedImplementationDetails: [
          {
            requirementTempKey: "req-2",
            unresolvedDetail:
              "Webhook signing mechanism, payload schema, and retry policy are unspecified.",
            whyMaterial:
              "Engineers cannot integrate external CRM webhook delivery safely without payload, signing, and retry contracts.",
          },
          {
            requirementTempKey: "req-3",
            unresolvedDetail:
              "Allowed task status values and valid transitions ('standard statuses') are undefined.",
            whyMaterial:
              "Workflow state machine cannot be built without exact statuses.",
          },
        ],
      };

      const stageC = {
        analysisSummary: "One audit-log retention decision missing plus two unclear items.",
        missingDecisions: [
          {
            tempKey: "md-1",
            title: "Webhook Signing and Retention Compliance Policy",
            description:
              "HMAC secret rotation and failed webhook dead-letter retention policy are absent.",
            impactSummary: "Blocks webhook security architecture.",
            severity: "high" as const,
            relatedRequirementTempKeys: ["req-2"],
            suggestedQuestion:
              "Which webhook signing standard and dead-letter retention policy should apply?",
          },
        ],
        clarificationQuestions: [
          {
            tempKey: "cq-1",
            question: "What exact task statuses and transitions should apply?",
            context: "Source relies on undefined 'standard statuses'.",
            recipientRole: "Product Owner",
            targetMissingDecisionTempKey: null,
            targetRequirementTempKey: "req-3",
          },
          {
            tempKey: "cq-2",
            question:
              "What webhook signing mechanism, payload format, and retry policy should apply?",
            context: "CRM webhook contract is open.",
            recipientRole: "Engineering Lead",
            targetMissingDecisionTempKey: "md-1",
            targetRequirementTempKey: "req-2",
          },
        ],
      };

      const mockGenerate = vi.fn(async (options: { userPrompt: string }) => {
        if (options.userPrompt.includes(EXTRACTION_PROMPT_VERSION)) return stageA;
        if (options.userPrompt.includes(CLASSIFICATION_PROMPT_VERSION)) return stageB;
        return stageC;
      });

      const result = await analyzeRequirements(
        {
          projectId: PROJECT_ID,
          projectName: "CRM Portal",
          sourceLabel: "Product Spec",
          sourceType: "document",
          sourceText: genericSource,
        },
        {
          generateStructured:
            mockGenerate as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
        },
      );

      expect(
        result.requirements
          .filter((r) => r.requirement.classification === "confirmed")
          .map((r) => r.tempKey),
      ).toEqual(["req-1"]);
      expect(
        result.requirements
          .filter((r) => r.requirement.classification === "unclear")
          .map((r) => r.tempKey),
      ).toEqual(["req-2", "req-3"]);
      expect(result.missingDecisions.map((d) => d.tempKey)).toEqual(["md-1"]);
      expect(
        result.requirements.every((r) => r.requirement.approvalStatus === "pending"),
      ).toBe(true);
      // req-1 score: 70*0.40 + 40*0.25 + 80*0.25 + 80*0.10 = 28+10+20+8 = 66 (high)
      expect(result.requirements[0]?.requirement.importance.weightedScore).toBe(
        66,
      );
      expect(result.requirements[0]?.requirement.importance.priorityBand).toBe(
        "high",
      );
    });

    it("does NOT infer a downgrade from unrelated prose in analysisSummary when confirmed items have no linked unresolved details", async () => {
      const explicitSource = [
        "1. CSV Invoice Export: Finance users must export monthly invoice summaries strictly in UTF-8 CSV format.",
        "2. Admin Access: Only admins can edit billing rules.",
      ].join("\n");

      const explicitStage = {
        analysisSummary:
          "Invoice CSV export and standard admin access are confirmed; no export ambiguities remain despite vague notes about future standard exports.",
        confirmedRequirements: [
          {
            tempKey: "req-1",
            title: "CSV Invoice Export",
            description:
              "Finance users export monthly invoice summaries in UTF-8 CSV format.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: {
              scopeImpact: 6,
              timeCostImpact: 4,
              dependencyImpact: 3,
              urgency: 5,
            },
            factorRationales: {
              timeCostImpact: "Standard CSV serialization endpoint.",
            },
            evidence: [
              {
                sourceType: "document" as const,
                sourceLabel: "Finance Spec",
                excerpt:
                  "1. CSV Invoice Export: Finance users must export monthly invoice summaries strictly in UTF-8 CSV format.",
                locationHint: null,
                confidenceNote: "Format CSV explicitly specified.",
              },
            ],
            ambiguityNotes: null,
          },
        ],
        unclearRequirements: [],
        unresolvedImplementationDetails: [],
        missingDecisions: [],
        clarificationQuestions: [],
      };

      const stageC = {
        analysisSummary: "All stated export formats are confirmed.",
        missingDecisions: [],
        clarificationQuestions: [],
      };

      const mockGenerate = vi.fn(async (options: { userPrompt: string }) => {
        if (options.userPrompt.includes(MISSING_INFO_PROMPT_VERSION)) return stageC;
        return explicitStage;
      });

      const result = await analyzeRequirements(
        {
          projectId: PROJECT_ID,
          projectName: "Explicit CSV Portal",
          sourceLabel: "Finance Spec",
          sourceType: "document",
          sourceText: explicitSource,
        },
        {
          generateStructured:
            mockGenerate as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
        },
      );

      expect(result.requirements[0]?.requirement.classification).toBe(
        "confirmed",
      );
    });

    it("rejects invalid requirementTempKey references in unresolvedImplementationDetails and extra fields in strict Stage B schema", async () => {
      const badRefStageB = {
        ...cloneFixture(),
        unresolvedImplementationDetails: [
          {
            requirementTempKey: "req-999",
            unresolvedDetail: "Dangling detail reference",
            whyMaterial: "Should fail reference validation.",
          },
        ],
      };

      const mockBadRef = vi.fn(async (options: { userPrompt: string }) => {
        if (options.userPrompt.includes(CLASSIFICATION_PROMPT_VERSION)) {
          return badRefStageB;
        }
        return cloneFixture();
      });

      await expect(
        analyzeRequirements(
          {
            projectId: PROJECT_ID,
            projectName: "Dangling Detail Ref Test",
            sourceLabel: "Notes",
            sourceType: "note",
            sourceText: COMBINED_SINGLE_SOURCE,
          },
          {
            generateStructured:
              mockBadRef as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
          },
        ),
      ).rejects.toMatchObject({
        name: "GeminiGroundingError",
        issues: expect.arrayContaining([
          expect.objectContaining({
            code: "INVALID_UNRESOLVED_DETAIL_REQUIREMENT_REF",
            invalidReference: "req-999",
          }),
        ]),
      });

      // Strict Zod rejection on unknown property inside Stage B payload
      const strictCheck = aiClassificationStageOutputSchema.safeParse({
        ...cloneStageBFixture(),
        unexpectedExtraField: true,
      });
      expect(strictCheck.success).toBe(false);
    });

    it("requires unresolvedImplementationDetails in aiClassificationStageOutputSchema and fails closed when omitted", async () => {
      const missingFieldPayload = cloneFixture();
      const missingFieldParse =
        aiClassificationStageOutputSchema.safeParse(missingFieldPayload);
      expect(missingFieldParse.success).toBe(false);

      const emptyDetailsParse = aiClassificationStageOutputSchema.safeParse({
        ...cloneFixture(),
        unresolvedImplementationDetails: [],
      });
      expect(emptyDetailsParse.success).toBe(true);

      const populatedDetailsParse = aiClassificationStageOutputSchema.safeParse({
        ...cloneFixture(),
        unresolvedImplementationDetails: [
          {
            requirementTempKey: "req-2",
            unresolvedDetail: "Billing export format (CSV vs PDF) unspecified.",
            whyMaterial: "Format drives export serialization and tests.",
          },
        ],
      });
      expect(populatedDetailsParse.success).toBe(true);

      // End-to-end analyzeRequirements fails closed with GeminiInvalidOutputError if Stage B omits unresolvedImplementationDetails.
      let callCount = 0;
      mockSdkGenerateContent.mockImplementation(async () => {
        callCount += 1;
        if (callCount === 1) {
          return { text: JSON.stringify(cloneFixture()) };
        }
        return { text: JSON.stringify(cloneFixture()) };
      });

      await expect(
        analyzeRequirements({
          projectId: PROJECT_ID,
          projectName: "Missing Unresolved Details Check",
          sourceLabel: "Notes",
          sourceType: "note",
          sourceText: COMBINED_SINGLE_SOURCE,
        }),
      ).rejects.toMatchObject({
        name: "GeminiInvalidOutputError",
        reason: "SCHEMA_VALIDATION_FAILED",
      });
      expect(callCount).toBe(2);
    });

    it("preserves multi-source grounding, pending approval, and deterministic scoring after Stage B normalization", async () => {
      const stageATranscript = {
        ...cloneFixture(),
        unclearRequirements: [],
        missingDecisions: [],
        clarificationQuestions: [],
      };
      const stageAEmail = {
        ...cloneFixture(),
        confirmedRequirements: [
          {
            tempKey: "req-2",
            title: "Invoice Export",
            description: "Finance wants monthly invoice export.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: {
              scopeImpact: 50,
              timeCostImpact: 40,
              dependencyImpact: 30,
              urgency: 50,
            },
            evidence: [
              {
                sourceType: "email" as const,
                sourceLabel: "Client Follow-up Email",
                excerpt: EMAIL_SOURCE,
                locationHint: "Line 1",
                confidenceNote: null,
              },
            ],
            ambiguityNotes: null,
          },
        ],
        unclearRequirements: [],
        missingDecisions: [],
        clarificationQuestions: [],
      };
      const stageBContradicted = {
        analysisSummary: "Transcript and email requirements confirmed.",
        confirmedRequirements: [
          ...structuredClone(stageATranscript.confirmedRequirements),
          ...structuredClone(stageAEmail.confirmedRequirements),
        ],
        unclearRequirements: [],
        unresolvedImplementationDetails: [
          {
            requirementTempKey: "req-2",
            unresolvedDetail: "Invoice export format (CSV vs PDF) is unspecified.",
            whyMaterial: "Requires concrete file format selection.",
          },
        ],
        missingDecisions: [],
        clarificationQuestions: [],
      };
      // Set exact transcript source label matching input
      stageATranscript.confirmedRequirements[0]!.evidence[0]!.sourceLabel =
        "Kickoff Discovery Call";
      stageBContradicted.confirmedRequirements[0]!.evidence[0]!.sourceLabel =
        "Kickoff Discovery Call";

      const stageC = {
        analysisSummary: "Clarify invoice export format.",
        missingDecisions: [],
        clarificationQuestions: [
          {
            tempKey: "cq-1",
            question: "Which invoice export format is required?",
            context: "Email omitted export format.",
            recipientRole: "Finance Lead",
            targetMissingDecisionTempKey: null,
            targetRequirementTempKey: "req-2",
          },
        ],
      };

      let extractCount = 0;
      const mockGenerate = vi.fn(async (options: { userPrompt: string }) => {
        if (options.userPrompt.includes(EXTRACTION_PROMPT_VERSION)) {
          extractCount += 1;
          return extractCount === 1 ? stageATranscript : stageAEmail;
        }
        if (options.userPrompt.includes(CLASSIFICATION_PROMPT_VERSION)) {
          return stageBContradicted;
        }
        return stageC;
      });

      const result = await analyzeRequirements(
        {
          projectId: PROJECT_ID,
          projectName: "Multi-Source Consistency Portal",
          sources: [
            {
              sourceType: "transcript",
              sourceLabel: "Kickoff Discovery Call",
              sourceText: TRANSCRIPT_SOURCE,
            },
            {
              sourceType: "email",
              sourceLabel: "Client Follow-up Email",
              sourceText: EMAIL_SOURCE,
            },
          ],
        },
        {
          generateStructured:
            mockGenerate as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
        },
      );

      const req1 = result.requirements.find((r) => r.tempKey === "req-1")!;
      const req2 = result.requirements.find((r) => r.tempKey === "req-2")!;

      expect(req1.requirement.classification).toBe("confirmed");
      expect(req1.requirement.evidence[0]?.sourceType).toBe("transcript");
      expect(req1.requirement.evidence[0]?.sourceLabel).toBe(
        "Kickoff Discovery Call",
      );

      expect(req2.requirement.classification).toBe("unclear");
      expect(req2.requirement.evidence[0]?.sourceType).toBe("email");
      expect(req2.requirement.evidence[0]?.sourceLabel).toBe(
        "Client Follow-up Email",
      );
      expect(req2.requirement.evidence[0]?.excerpt).toBe(EMAIL_SOURCE);
      expect(req2.requirement.approvalStatus).toBe("pending");
      // 50*0.40 + 40*0.25 + 30*0.25 + 50*0.10 = 42.5 (medium)
      expect(req2.requirement.importance.weightedScore).toBe(42.5);
      expect(req2.requirement.importance.priorityBand).toBe("medium");
    });
  });

  describe("Milestone 6C full-pipeline regression and failure-handling evaluation", () => {
    it("executes live-like Stage A -> B -> C -> D -> E aggregation via real SDK validation with distinct stage schemas", async () => {
      const stageAOutput = cloneFixture();
      stageAOutput.confirmedRequirements[0]!.evidence[0]!.sourceType = "email";
      stageAOutput.confirmedRequirements[0]!.evidence[0]!.sourceLabel =
        "Discovery Pack";
      stageAOutput.unclearRequirements[0]!.evidence[0]!.sourceType = "email";
      stageAOutput.unclearRequirements[0]!.evidence[0]!.sourceLabel =
        "Discovery Pack";

      const stageBOutput = {
        ...structuredClone(stageAOutput),
        confirmedRequirements: [
          {
            ...structuredClone(stageAOutput.confirmedRequirements[0]!),
            importanceFactors: {
              scopeImpact: 90,
              timeCostImpact: 80,
              dependencyImpact: 90,
              urgency: 70,
            },
          },
        ],
        unclearRequirements: [
          {
            ...structuredClone(stageAOutput.unclearRequirements[0]!),
            importanceFactors: {
              scopeImpact: 99.99,
              timeCostImpact: 80,
              dependencyImpact: 0,
              urgency: 0,
            },
          },
        ],
        unresolvedImplementationDetails: [
          {
            requirementTempKey: "req-2",
            unresolvedDetail: "Billing export format and cutoff timezone unspecified.",
            whyMaterial: "Format and timezone rules drive export queries and tests.",
          },
        ],
      };

      const stageCOutput = {
        analysisSummary: "Stage C gap synthesis.",
        missingDecisions: [
          ...structuredClone(stageAOutput.missingDecisions),
          {
            tempKey: "gap-2",
            title: "Enterprise SSO Identity Gateway Choice",
            description:
              "Notes mention future SSO support, but no decision exists on SAML 2.0 or OIDC provider.",
            impactSummary: "Impacts authentication architecture.",
            severity: "critical" as const,
            relatedRequirementTempKeys: ["req-1"],
            suggestedQuestion: "Which enterprise SSO protocol is required?",
          },
        ],
        clarificationQuestions: structuredClone(
          stageAOutput.clarificationQuestions,
        ),
      };

      const capturedCalls: Array<{
        contents: string;
        schema: Record<string, unknown>;
      }> = [];
      let callIdx = 0;

      mockSdkGenerateContent.mockImplementation(
        async (params: {
          contents: string;
          config?: { responseJsonSchema?: Record<string, unknown> };
        }) => {
          callIdx += 1;
          capturedCalls.push({
            contents: params.contents,
            schema: params.config?.responseJsonSchema ?? {},
          });
          if (callIdx === 1) return { text: JSON.stringify(stageAOutput) };
          if (callIdx === 2) return { text: JSON.stringify(stageBOutput) };
          return { text: JSON.stringify(stageCOutput) };
        },
      );

      const result = await analyzeRequirements({
        projectId: PROJECT_ID,
        projectName: "Full Pipeline 6C Portal",
        projectSummary: "Discovery briefing",
        sourceLabel: "Discovery Pack",
        sourceType: "email",
        sourceText: COMBINED_SINGLE_SOURCE,
      });

      expect(callIdx).toBe(3);
      expect(capturedCalls[0]?.contents).toContain(EXTRACTION_PROMPT_VERSION);
      expect(capturedCalls[0]?.schema).toEqual(
        AI_ANALYSIS_STRUCTURED_OUTPUT_JSON_SCHEMA,
      );
      expect(capturedCalls[1]?.contents).toContain(CLASSIFICATION_PROMPT_VERSION);
      expect(capturedCalls[1]?.schema).toEqual(
        AI_CLASSIFICATION_STAGE_JSON_SCHEMA,
      );
      expect(capturedCalls[2]?.contents).toContain(MISSING_INFO_PROMPT_VERSION);
      expect(capturedCalls[2]?.schema).toEqual(
        AI_MISSING_INFO_STAGE_JSON_SCHEMA,
      );

      // Deduplicated Stage C gaps: gap-1 + duplicate gap-2 collapsed to 1 critical missing decision
      expect(result.missingDecisions).toHaveLength(1);
      expect(result.missingDecisions[0]?.severity).toBe("critical");

      // Sequential deterministic codes + unrounded priority check on req-2 (59.996 -> medium, rounded 60)
      expect(result.requirements.map((r) => r.requirement.code)).toEqual([
        "REQ-001",
        "REQ-002",
      ]);
      // req-1: 90*0.40 + 80*0.25 + 90*0.25 + 70*0.10 = 36 + 20 + 22.5 + 7 = 85.5 (critical)
      expect(result.requirements[0]?.requirement.importance.weightedScore).toBe(
        85.5,
      );
      expect(result.requirements[0]?.requirement.importance.priorityBand).toBe(
        "critical",
      );
      expect(result.requirements[1]?.requirement.importance.weightedScore).toBe(
        60,
      );
      expect(result.requirements[1]?.requirement.importance.priorityBand).toBe(
        "medium",
      );
      expect(
        result.requirements.every(
          (r) =>
            r.requirement.approvalStatus === "pending" &&
            r.requirement.approvedBy === null &&
            r.requirement.approvedAt === null,
        ),
      ).toBe(true);
      expect(result.requirements[0]?.requirement.evidence[0]?.excerpt).toBe(
        TRANSCRIPT_SOURCE,
      );
      expect(result.requirements[0]?.requirement.evidence[0]?.sourceType).toBe(
        "email",
      );
    });

    it("fails cleanly without partial results across Stage A, B, and C for malformed JSON, schema violations, timeouts, and upstream secret-masked errors", async () => {
      const stages = ["stage_a", "stage_b", "stage_c"] as const;
      const stageA = cloneFixture();
      const stageB = cloneStageBFixture();

      for (const failStage of stages) {
        const succeedUpTo = (targetIdx: number) => {
          let idx = 0;
          mockSdkGenerateContent.mockReset();
          mockSdkGenerateContent.mockImplementation(async () => {
            idx += 1;
            if (idx < targetIdx) {
              return {
                text: JSON.stringify(idx === 1 ? stageA : stageB),
              };
            }
            if (failStage === "stage_a" && idx === 1) {
              return { text: "{invalid json" };
            }
            if (failStage === "stage_b" && idx === 2) {
              return { text: "{invalid json" };
            }
            return { text: "{invalid json" };
          });
        };

        const targetCall = failStage === "stage_a" ? 1 : failStage === "stage_b" ? 2 : 3;

        // 1. Malformed JSON -> GeminiInvalidOutputError(MALFORMED_JSON)
        succeedUpTo(targetCall);
        let malformedErr: unknown;
        try {
          await analyzeRequirements({
            projectId: PROJECT_ID,
            projectName: "Failure Test",
            sourceLabel: "Notes",
            sourceType: "note",
            sourceText: COMBINED_SINGLE_SOURCE,
          });
        } catch (err) {
          malformedErr = err;
        }
        expect(malformedErr).toBeInstanceOf(GeminiInvalidOutputError);
        expect(malformedErr).toMatchObject({
          code: "GEMINI_INVALID_OUTPUT_ERROR",
          httpStatusHint: 502,
          reason: "MALFORMED_JSON",
        });

        // 2. Schema validation failure -> GeminiInvalidOutputError(SCHEMA_VALIDATION_FAILED)
        let schemaIdx = 0;
        mockSdkGenerateContent.mockReset();
        mockSdkGenerateContent.mockImplementation(async () => {
          schemaIdx += 1;
          if (schemaIdx < targetCall) {
            return {
              text: JSON.stringify(schemaIdx === 1 ? stageA : stageB),
            };
          }
          // Missing required stage fields on target stage
          return {
            text: JSON.stringify(
              failStage === "stage_b"
                ? cloneFixture() // lacks required unresolvedImplementationDetails
                : { analysisSummary: "incomplete" },
            ),
          };
        });
        await expect(
          analyzeRequirements({
            projectId: PROJECT_ID,
            projectName: "Schema Failure",
            sourceLabel: "Notes",
            sourceType: "note",
            sourceText: COMBINED_SINGLE_SOURCE,
          }),
        ).rejects.toMatchObject({
          name: "GeminiInvalidOutputError",
          code: "GEMINI_INVALID_OUTPUT_ERROR",
          httpStatusHint: 502,
          reason: "SCHEMA_VALIDATION_FAILED",
        });

        // 3. Timeout error -> GeminiTimeoutError (504)
        let timeoutIdx = 0;
        mockSdkGenerateContent.mockReset();
        mockSdkGenerateContent.mockImplementation(async () => {
          timeoutIdx += 1;
          if (timeoutIdx < targetCall) {
            return {
              text: JSON.stringify(timeoutIdx === 1 ? stageA : stageB),
            };
          }
          throw Object.assign(new Error("The operation was aborted"), {
            name: "AbortError",
          });
        });
        await expect(
          analyzeRequirements({
            projectId: PROJECT_ID,
            projectName: "Timeout Failure",
            sourceLabel: "Notes",
            sourceType: "note",
            sourceText: COMBINED_SINGLE_SOURCE,
          }),
        ).rejects.toMatchObject({
          name: "GeminiTimeoutError",
          code: "GEMINI_TIMEOUT_ERROR",
          httpStatusHint: 504,
        });

        // 4. Upstream error with embedded key secret -> GeminiUpstreamError (502) & redacted message
        let upstreamIdx = 0;
        mockSdkGenerateContent.mockReset();
        mockSdkGenerateContent.mockImplementation(async () => {
          upstreamIdx += 1;
          if (upstreamIdx < targetCall) {
            return {
              text: JSON.stringify(upstreamIdx === 1 ? stageA : stageB),
            };
          }
          throw new ApiError({
            status: 429,
            message:
              "Quota hit on https://generativelanguage.googleapis.com?key=AIzaSySensitiveKey99999999",
          });
        });
        let upstreamErr: unknown;
        try {
          await analyzeRequirements({
            projectId: PROJECT_ID,
            projectName: "Upstream Secret Masking",
            sourceLabel: "Notes",
            sourceType: "note",
            sourceText: COMBINED_SINGLE_SOURCE,
          });
        } catch (err) {
          upstreamErr = err;
        }
        expect(upstreamErr).toBeInstanceOf(GeminiUpstreamError);
        expect(upstreamErr).toBeInstanceOf(GeminiError);
        const typedUpstream = upstreamErr as GeminiUpstreamError;
        expect(typedUpstream.code).toBe("GEMINI_UPSTREAM_ERROR");
        expect(typedUpstream.httpStatusHint).toBe(502);
        expect(typedUpstream.upstreamStatus).toBe(429);
        expect(typedUpstream.message).not.toContain("AIzaSySensitiveKey99999999");
        expect(typedUpstream.message).toContain("[REDACTED]");
      }
    });

    it("rejects Stage B rewritten evidence excerpts and fabricated missing-decision evidence fail-closed at Stage E", async () => {
      const stageA = cloneFixture();
      const stageBParaphrased = cloneStageBFixture();
      stageBParaphrased.confirmedRequirements[0]!.evidence[0]!.excerpt =
        "Every client must be given admin and viewer roles from launch.";

      let idx = 0;
      mockSdkGenerateContent.mockImplementation(async () => {
        idx += 1;
        if (idx === 1) return { text: JSON.stringify(stageA) };
        if (idx === 2) return { text: JSON.stringify(stageBParaphrased) };
        return {
          text: JSON.stringify({
            analysisSummary: "Stage C summary",
            missingDecisions: cloneFixture().missingDecisions,
            clarificationQuestions: cloneFixture().clarificationQuestions,
          }),
        };
      });

      await expect(
        analyzeRequirements({
          projectId: PROJECT_ID,
          projectName: "Stage B Excerpt Drift",
          sourceLabel: "Notes",
          sourceType: "note",
          sourceText: COMBINED_SINGLE_SOURCE,
        }),
      ).rejects.toMatchObject({
        name: "GeminiGroundingError",
        code: "GEMINI_GROUNDING_ERROR",
        httpStatusHint: 502,
        issues: expect.arrayContaining([
          expect.objectContaining({
            code: "UNGROUNDED_EVIDENCE_EXCERPT",
            tempKey: "req-1",
          }),
        ]),
      });

      // Direct Stage E grounding invariant rejects fabricated missing-decision evidence fail-closed,
      // AND Stage C runtime validation inside analyzeRequirements fails closed without stripping it.
      expect(
        (
          AI_MISSING_INFO_STAGE_JSON_SCHEMA.properties?.missingDecisions as {
            items?: { additionalProperties?: boolean };
          }
        )?.items?.additionalProperties,
      ).toBe(false);

      const analysisWithFabricatedMissingEvidence = {
        ...cloneFixture(),
        missingDecisions: [
          {
            ...cloneFixture().missingDecisions[0]!,
            evidence: [
              {
                sourceType: "note",
                sourceLabel: "Notes",
                excerpt: TRANSCRIPT_SOURCE,
                locationHint: null,
                confidenceNote: null,
              },
            ],
          },
        ],
      };

      expect(() =>
        assertAnalysisGrounded(
          analysisWithFabricatedMissingEvidence as AiAnalysisStructuredOutput,
          COMBINED_SINGLE_SOURCE,
        ),
      ).toThrowError(GeminiGroundingError);

      // 1) Via Gemini SDK mock -> generateStructuredOutput rejects with GeminiInvalidOutputError
      let sdkIdx = 0;
      mockSdkGenerateContent.mockReset();
      mockSdkGenerateContent.mockImplementation(async () => {
        sdkIdx += 1;
        if (sdkIdx === 1) return { text: JSON.stringify(cloneFixture()) };
        if (sdkIdx === 2) return { text: JSON.stringify(cloneStageBFixture()) };
        return {
          text: JSON.stringify({
            analysisSummary: "Stage C fabricated evidence.",
            missingDecisions:
              analysisWithFabricatedMissingEvidence.missingDecisions,
            clarificationQuestions: cloneFixture().clarificationQuestions,
          }),
        };
      });

      await expect(
        analyzeRequirements({
          projectId: PROJECT_ID,
          projectName: "SDK Fabricated Missing Decision Evidence",
          sourceLabel: "Notes",
          sourceType: "note",
          sourceText: COMBINED_SINGLE_SOURCE,
        }),
      ).rejects.toMatchObject({
        name: "GeminiInvalidOutputError",
        reason: "SCHEMA_VALIDATION_FAILED",
      });

      // 2) Via injected custom generateStructured -> fails closed with GeminiGroundingError BEFORE Zod stripping
      const mockWithInjectedStageC = vi.fn(
        async (options: { userPrompt: string }) => {
          if (options.userPrompt.includes(CLASSIFICATION_PROMPT_VERSION)) {
            return cloneStageBFixture();
          }
          if (options.userPrompt.includes(MISSING_INFO_PROMPT_VERSION)) {
            return {
              analysisSummary: "Stage C fabricated evidence.",
              missingDecisions:
                analysisWithFabricatedMissingEvidence.missingDecisions,
              clarificationQuestions: cloneFixture().clarificationQuestions,
            };
          }
          return cloneFixture();
        },
      );

      await expect(
        analyzeRequirements(
          {
            projectId: PROJECT_ID,
            projectName: "Injected Fabricated Missing Decision Evidence",
            sourceLabel: "Notes",
            sourceType: "note",
            sourceText: COMBINED_SINGLE_SOURCE,
          },
          {
            generateStructured:
              mockWithInjectedStageC as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
          },
        ),
      ).rejects.toMatchObject({
        name: "GeminiGroundingError",
        issues: expect.arrayContaining([
          expect.objectContaining({
            code: "FABRICATED_MISSING_DECISION_EVIDENCE",
          }),
        ]),
      });
    });

    it("rejects whitespace-only clarification references cleanly", async () => {
      const whitespaceClarRef = cloneFixture();
      whitespaceClarRef.clarificationQuestions[0]!.targetRequirementTempKey =
        "   ";

      await expect(
        analyzeRequirements(
          {
            projectId: PROJECT_ID,
            projectName: "Whitespace Clar Ref",
            sourceLabel: "Notes",
            sourceType: "note",
            sourceText: COMBINED_SINGLE_SOURCE,
          },
          {
            generateStructured: createStageRouter(
              whitespaceClarRef,
            ) as typeof import("@/lib/gemini/structured-output").generateStructuredOutput,
          },
        ),
      ).rejects.toMatchObject({
        name: "GeminiGroundingError",
        issues: expect.arrayContaining([
          expect.objectContaining({
            code: "INVALID_CLARIFICATION_REQUIREMENT_REF",
          }),
        ]),
      });
    });

    it("enforces strict Stage C runtime schema validation for evidence, null evidence, and unexpected properties without partial results", async () => {
      const validDecision = cloneStageCFixture().missingDecisions[0]!;
      const validQuestion = cloneStageCFixture().clarificationQuestions[0]!;

      // 1. Valid missing decisions without evidence pass and match canonical schema
      expect(aiStageCMissingDecisionSchema.safeParse(validDecision).success).toBe(
        true,
      );
      expect(
        aiStageCClarificationQuestionSchema.safeParse(validQuestion).success,
      ).toBe(true);
      expect(
        aiMissingInfoStageOutputSchema.safeParse(cloneStageCFixture()).success,
      ).toBe(true);

      // 2. Existing canonical AiMissingDecision contract does NOT declare `evidence`, so strict Stage C schema rejects `evidence: null`
      const withNullEvidence = { ...validDecision, evidence: null };
      expect(
        aiStageCMissingDecisionSchema.safeParse(withNullEvidence).success,
      ).toBe(false);

      // 3. Unexpected Stage C properties (root, missingDecisions[], clarificationQuestions[]) are rejected instead of stripped
      expect(
        aiMissingInfoStageOutputSchema.safeParse({
          ...cloneStageCFixture(),
          confirmedRequirements: [],
        }).success,
      ).toBe(false);
      expect(
        aiMissingInfoStageOutputSchema.safeParse({
          ...cloneStageCFixture(),
          extraTopLevelField: "unexpected",
        }).success,
      ).toBe(false);
      expect(
        aiMissingInfoStageOutputSchema.safeParse({
          ...cloneStageCFixture(),
          missingDecisions: [{ ...validDecision, extraItemField: 123 }],
        }).success,
      ).toBe(false);
      expect(
        aiMissingInfoStageOutputSchema.safeParse({
          ...cloneStageCFixture(),
          clarificationQuestions: [{ ...validQuestion, extraQuestionField: "x" }],
        }).success,
      ).toBe(false);

      // 4. End-to-end analyzeRequirements fails closed via SDK on Stage C unexpected fields or evidence: null
      for (const badStageCPayload of [
        {
          ...cloneStageCFixture(),
          missingDecisions: [withNullEvidence],
        },
        {
          ...cloneStageCFixture(),
          confirmedRequirements: [],
        },
        {
          ...cloneStageCFixture(),
          missingDecisions: [{ ...validDecision, arbitraryKey: "bad" }],
        },
      ]) {
        let idx = 0;
        mockSdkGenerateContent.mockReset();
        mockSdkGenerateContent.mockImplementation(async () => {
          idx += 1;
          if (idx === 1) return { text: JSON.stringify(cloneFixture()) };
          if (idx === 2) return { text: JSON.stringify(cloneStageBFixture()) };
          return { text: JSON.stringify(badStageCPayload) };
        });

        await expect(
          analyzeRequirements({
            projectId: PROJECT_ID,
            projectName: "Strict Stage C Guard",
            sourceLabel: "Notes",
            sourceType: "note",
            sourceText: COMBINED_SINGLE_SOURCE,
          }),
        ).rejects.toMatchObject({
          name: "GeminiInvalidOutputError",
          reason: "SCHEMA_VALIDATION_FAILED",
        });
      }
    });

    it("reports resolvedModel matching configured GEMINI_MODEL when dependencies.model is omitted", async () => {
      const stageA = cloneFixture();
      delete stageA.modelMetadata;
      const stageBWithoutMetadata = {
        ...cloneFixture(),
        unresolvedImplementationDetails: [],
      };
      delete (stageBWithoutMetadata as { modelMetadata?: unknown }).modelMetadata;

      // 1. Configured via GEMINI_MODEL in server env (e.g., gemini-3.5-flash-lite)
      process.env.GEMINI_MODEL = "gemini-3.5-flash-lite";
      const seenModels: string[] = [];
      let callIdx = 0;
      mockSdkGenerateContent.mockImplementation(
        async (params: { model: string }) => {
          callIdx += 1;
          seenModels.push(params.model);
          if (callIdx === 1) return { text: JSON.stringify(stageA) };
          if (callIdx === 2) {
            return { text: JSON.stringify(stageBWithoutMetadata) };
          }
          return { text: JSON.stringify(cloneStageCFixture()) };
        },
      );

      const configuredResult = await analyzeRequirements({
        projectId: PROJECT_ID,
        projectName: "Configured Model Metadata Check",
        sourceLabel: "Notes",
        sourceType: "note",
        sourceText: COMBINED_SINGLE_SOURCE,
      });

      expect(seenModels).toEqual([
        "gemini-3.5-flash-lite",
        "gemini-3.5-flash-lite",
        "gemini-3.5-flash-lite",
      ]);
      expect(configuredResult.modelMetadata.model).toBe(
        "gemini-3.5-flash-lite",
      );
      expect(configuredResult.structuredOutput.modelMetadata?.model).toBe(
        "gemini-3.5-flash-lite",
      );

      // 2. Unset GEMINI_MODEL falls back cleanly to getServerEnv().geminiModel ("gemini-2.5-flash")
      delete process.env.GEMINI_MODEL;
      callIdx = 0;
      seenModels.length = 0;
      const defaultResult = await analyzeRequirements({
        projectId: PROJECT_ID,
        projectName: "Default Model Metadata Check",
        sourceLabel: "Notes",
        sourceType: "note",
        sourceText: COMBINED_SINGLE_SOURCE,
      });

      expect(seenModels).toEqual([
        "gemini-2.5-flash",
        "gemini-2.5-flash",
        "gemini-2.5-flash",
      ]);
      expect(defaultResult.modelMetadata.model).toBe("gemini-2.5-flash");
      expect(defaultResult.structuredOutput.modelMetadata?.model).toBe(
        "gemini-2.5-flash",
      );
    });
  });

  describe("Milestone 6D targeted AI quality and regression protections", () => {
    it("forwards Stage B unresolved details to Stage C, recovers Freelancer missing decisions without false merging, and preserves optional padding avoidance", async () => {
      const freelancerStageA = {
        analysisSummary:
          "Extracted Freelancer workflow, collaboration, uploads, task tracking, submission, and revisions.",
        confirmedRequirements: [
          {
            tempKey: "req-1",
            title: "Client-Freelancer Direct Collaboration",
            description:
              "Clients collaborate directly with assigned freelancers inside the project portal.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: {
              scopeImpact: 8,
              timeCostImpact: 5,
              dependencyImpact: 8,
              urgency: 8,
            },
            factorRationales: {
              scopeImpact: "Core collaborative portal loop.",
              timeCostImpact: "Workspace access and participant views.",
              dependencyImpact: "Enables all shared files and tasks.",
              urgency: "Launch-critical foundation.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Founder: We need a clean project portal where our clients collaborate directly with assigned freelancers.",
                locationHint: "Turn 1",
                confidenceNote: "Explicit opening portal collaboration need.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-2",
            title: "Project Workspace File Uploads",
            description:
              "Clients and freelancers upload design assets and project documents inside workspaces.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: {
              scopeImpact: 70,
              timeCostImpact: 50,
              dependencyImpact: 60,
              urgency: 70,
            },
            factorRationales: {
              scopeImpact: "Core artifact sharing.",
              timeCostImpact: "File storage integration.",
              dependencyImpact: "Supports deliverable reviews.",
              urgency: "Needed for MVP collaboration.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Inside a project workspace, both clients and freelancers need to upload files such as design assets and project documents.",
                locationHint: "Turn 3",
                confidenceNote: "Explicitly stated.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-3",
            title: "Task Deadlines Display",
            description:
              "Tasks support explicit deadlines and display upcoming or overdue due dates.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: {
              scopeImpact: 7,
              timeCostImpact: 4,
              dependencyImpact: 6,
              urgency: 7,
            },
            factorRationales: {
              scopeImpact: "Tracks project schedules.",
              timeCostImpact: "Date comparisons and UI badges.",
              dependencyImpact: "Supports status management.",
              urgency: "Core timeline visibility.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Tasks inside each project must support explicit deadlines and display upcoming or overdue due dates.",
                locationHint: "Turn 5",
                confidenceNote: "Explicit requirement.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-4",
            title: "Freelancer Task Progress Updates",
            description:
              "Freelancers update assigned task progress across standard statuses.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: {
              scopeImpact: 8,
              timeCostImpact: 5,
              dependencyImpact: 7,
              urgency: 8,
            },
            factorRationales: {
              scopeImpact: "Primary freelancer progress workflow.",
              timeCostImpact: "State transition UI and persistence.",
              dependencyImpact: "Feeds submission and review.",
              urgency: "Core operational workflow.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Freelancers must be able to update their assigned task progress across standard statuses and submit work for client review.",
                locationHint: "Turn 6",
                confidenceNote: "Split atomic status behavior.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-5",
            title: "Deliverable Submission for Client Review",
            description:
              "Freelancers submit completed task deliverables for client review.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: {
              scopeImpact: 7,
              timeCostImpact: 5,
              dependencyImpact: 8,
              urgency: 8,
            },
            factorRationales: {
              scopeImpact: "Handoff from execution to client sign-off.",
              timeCostImpact: "Submission state and review notification.",
              dependencyImpact: "Prerequisite for revisions and final sign-off.",
              urgency: "Required for client acceptance.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Freelancers must be able to update their assigned task progress across standard statuses and submit work for client review.",
                locationHint: "Turn 6",
                confidenceNote: "Split atomic handoff behavior.",
              },
            ],
            ambiguityNotes: null,
          },
        ],
        unclearRequirements: [
          {
            tempKey: "req-6",
            title: "Revision Cycle and Rework Scope",
            description:
              "Clients get a fair revision cycle on deliverables before final sign-off, with rework criteria undefined.",
            category: "functional" as const,
            classification: "unclear" as const,
            importanceFactors: {
              scopeImpact: 6,
              timeCostImpact: 5,
              dependencyImpact: 5,
              urgency: 6,
            },
            factorRationales: {
              scopeImpact: "Governs deliverable acceptance.",
              timeCostImpact: "Cycle counter and rework routing.",
              dependencyImpact: "Blocks final sign-off closure.",
              urgency: "Needed before client launch.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "For revisions, clients should get a fair revision cycle on deliverables before final sign-off, though what counts as a normal revision versus out-of-scope rework still feels fuzzy.",
                locationHint: "Turn 7",
                confidenceNote: "Explicitly fuzzy boundary.",
              },
            ],
            ambiguityNotes:
              "Fair revision cycle count and out-of-scope rework boundary are undecided.",
          },
        ],
        missingDecisions: [],
        clarificationQuestions: [],
      };

      const freelancerStageB = {
        analysisSummary:
          "Confirmed core collaboration, deadline display, and deliverable submission; downgraded upload constraints, task statuses, and revision boundaries as unclear.",
        unresolvedImplementationDetails: [
          {
            requirementTempKey: "req-2",
            unresolvedDetail:
              "Allowed file formats, maximum file size, and workspace storage quota limits are unspecified.",
            whyMaterial:
              "Developers need validation bounds and storage limits before implementing uploads.",
          },
          {
            requirementTempKey: "req-4",
            unresolvedDetail:
              "Specific allowed status values and transition rules for 'standard statuses' are undefined.",
            whyMaterial:
              "State enums and transitions must be explicit for workflow implementation and testing.",
          },
          {
            requirementTempKey: "req-6",
            unresolvedDetail:
              "Allowed revision cycle count and normal revision vs out-of-scope rework criteria are undefined.",
            whyMaterial:
              "Workflow rules cannot enforce revision limits or rework escalation without explicit policy criteria.",
          },
          {
            requirementTempKey: "req-3",
            unresolvedDetail:
              "Exact lead-time wording for displaying 'upcoming' deadlines is unspecified.",
            whyMaterial:
              "Minor display threshold wording adjustment.",
          },
        ],
        confirmedRequirements: [
          freelancerStageA.confirmedRequirements[0]!,
          freelancerStageA.confirmedRequirements[4]!,
        ],
        unclearRequirements: [
          {
            ...freelancerStageA.confirmedRequirements[1]!,
            classification: "unclear" as const,
            ambiguityNotes:
              "Accepted file formats, max upload size, and storage quota limits are unspecified.",
          },
          {
            ...freelancerStageA.confirmedRequirements[2]!,
            classification: "unclear" as const,
            ambiguityNotes:
              "Upcoming deadline display lead-time window is minor wording detail.",
          },
          {
            ...freelancerStageA.confirmedRequirements[3]!,
            classification: "unclear" as const,
            ambiguityNotes:
              "Allowed status list and transitions for 'standard statuses' are not defined.",
          },
          {
            ...freelancerStageA.unclearRequirements[0]!,
            ambiguityNotes:
              "Fair revision cycle count and out-of-scope rework boundary are undecided.",
          },
        ],
        missingDecisions: [],
        clarificationQuestions: [],
      };

      const freelancerStageC = {
        analysisSummary:
          "Captured genuine open decisions covering upload limits, task statuses, revision scope boundaries, collaboration/task ownership, and post-completion file retention without padding minor wording items.",
        missingDecisions: [
          {
            tempKey: "md-1",
            title: "Workspace File Upload and Storage Limits",
            description:
              "Allowed file formats, maximum upload size, and total workspace storage quotas have not been defined.",
            impactSummary:
              "Blocks upload validation rules and storage capacity planning.",
            severity: "medium" as const,
            relatedRequirementTempKeys: ["req-2"],
            suggestedQuestion:
              "What file formats, maximum file size, and per-project storage limits apply to uploads?",
          },
          {
            tempKey: "md-2",
            title: "Post-Completion File Retention Policy",
            description:
              "No policy exists for how long uploaded files are kept after a project finishes.",
            impactSummary:
              "Risks unbounded archival storage costs or premature deletion.",
            severity: "medium" as const,
            relatedRequirementTempKeys: ["req-2"],
            suggestedQuestion:
              "How long should uploaded files be kept after a project finishes?",
          },
          {
            tempKey: "md-3",
            title: "Task Progress Statuses and Transitions",
            description:
              "Exact allowed status values and valid state transitions for 'standard statuses' are undefined.",
            impactSummary:
              "Blocks workflow state machine and QA transition tests.",
            severity: "high" as const,
            relatedRequirementTempKeys: ["req-4"],
            suggestedQuestion:
              "Which exact status values and state transitions should tasks support?",
          },
          {
            tempKey: "md-4",
            title: "Revision Cycle Limits and Rework Scope",
            description:
              "Criteria distinguishing normal revisions from out-of-scope rework and revision count caps are undecided.",
            impactSummary:
              "Leaves client review sign-off and billing scope gates undefined.",
            severity: "high" as const,
            relatedRequirementTempKeys: ["req-6"],
            suggestedQuestion:
              "How many revisions are included and what separates a normal revision from out-of-scope rework?",
          },
          {
            tempKey: "md-5",
            title: "Collaboration, Task Assignment, and Sign-Off Ownership",
            description:
              "Who assigns freelancers, creates/assigns tasks, and grants final client sign-off has not been explicitly defined.",
            impactSummary:
              "Leaves workflow handoff permissions between founders, clients, and freelancers incomplete.",
            severity: "high" as const,
            relatedRequirementTempKeys: ["req-1", "req-5", "req-6"],
            suggestedQuestion:
              "Who can assign freelancers and tasks inside a project, and how is final client sign-off recorded?",
          },
        ],
        clarificationQuestions: [
          {
            tempKey: "cq-1",
            question:
              "What file formats, max file size, and storage limits apply to project uploads?",
            context: "Needed to validate client and freelancer file uploads.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-1",
            targetRequirementTempKey: "req-2",
          },
          {
            tempKey: "cq-2",
            question:
              "How long should uploaded project files be kept after a project finishes?",
            context: "Post-completion retention duration is currently undecided.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-2",
            targetRequirementTempKey: "req-2",
          },
          {
            tempKey: "cq-3",
            question:
              "Which exact status values and transitions should govern task progress updates?",
            context: "Stage B flagged undefined 'standard statuses'.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-3",
            targetRequirementTempKey: "req-4",
          },
          {
            tempKey: "cq-4",
            question:
              "How many revision cycles are included and what criteria define out-of-scope rework?",
            context: "Normal revision vs rework boundaries remain fuzzy.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-4",
            targetRequirementTempKey: "req-6",
          },
          {
            tempKey: "cq-5",
            question:
              "Who assigns freelancers and tasks, and what permissions apply to client deliverable sign-off?",
            context: "Workflow ownership across connected steps needs confirmation.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-5",
            targetRequirementTempKey: "req-5",
          },
          {
            tempKey: "cq-6",
            question:
              "How many days ahead should deadlines appear in the 'upcoming' display bucket?",
            context: "Clarifies UI display filter without requiring a policy decision.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: null,
            targetRequirementTempKey: "req-3",
          },
        ],
      };

      const capturedPrompts: string[] = [];
      let callIdx = 0;
      mockSdkGenerateContent.mockImplementation(
        async (params: { contents?: string }) => {
          callIdx += 1;
          capturedPrompts.push(String(params.contents ?? ""));
          if (callIdx === 1) return { text: JSON.stringify(freelancerStageA) };
          if (callIdx === 2) return { text: JSON.stringify(freelancerStageB) };
          return { text: JSON.stringify(freelancerStageC) };
        },
      );

      const result = await analyzeRequirements({
        projectId: PROJECT_ID,
        projectName: BRIEF_C_FREELANCER.projectName,
        sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
        sourceType: BRIEF_C_FREELANCER.sourceType,
        sourceText: BRIEF_C_FREELANCER.sourceText,
      });

      // Stage C receives unresolvedImplementationDetails from Stage B cleanly.
      expect(capturedPrompts[2]).toContain("<unresolved_implementation_details>");
      expect(capturedPrompts[2]).toContain("req-2: Allowed file formats");
      expect(capturedPrompts[2]).toContain("req-4: Specific allowed status values");
      expect(capturedPrompts[2]).toContain("req-6: Allowed revision cycle count");

      // Upload limits and post-completion file retention must NOT falsely merge despite sharing req-2 & file/storage terms.
      expect(result.missingDecisions.map((d) => d.title)).toEqual([
        "Workspace File Upload and Storage Limits",
        "Post-Completion File Retention Policy",
        "Task Progress Statuses and Transitions",
        "Revision Cycle Limits and Rework Scope",
        "Collaboration, Task Assignment, and Sign-Off Ownership",
      ]);

      // Unclear count (4) need not force 1:1 padding for minor wording item req-3, while all 5 genuine decisions stay linked.
      expect(result.structuredOutput.unclearRequirements).toHaveLength(4);
      expect(
        result.clarificationQuestions.find((q) => q.tempKey === "cq-6")
          ?.targetMissingDecisionTempKey,
      ).toBeNull();
      expect(
        result.clarificationQuestions.filter(
          (q) => q.targetMissingDecisionTempKey !== null,
        ),
      ).toHaveLength(5);

      // All confirmed & unclear drafts carry factor-based importance rationale without duplicating ambiguityNotes.
      for (const draft of result.requirements) {
        expect(draft.requirement.approvalStatus).toBe("pending");
        expect(draft.requirement.importance.rationale).toBeTruthy();
        expect(draft.requirement.category).toBe("functional");
      }
      const req2Draft = result.requirements.find((r) => r.tempKey === "req-2")!;
      expect(req2Draft.requirement.importance.rationale).toContain(
        "Core artifact sharing.",
      );
      expect(req2Draft.requirement.importance.rationale).not.toContain(
        "Accepted file formats",
      );
    });

    it("keeps core RBAC confirmed while surgically downgrading only items with undefined role permissions in College Portal", async () => {
      const collegeStageA = {
        analysisSummary:
          "Extracted College RBAC, student records, report viewing, and report export.",
        confirmedRequirements: [
          {
            tempKey: "req-1",
            title: "Core Role-Based Permissions",
            description:
              "Enforce role-based permissions separating Admins, Faculty (assigned course sections), and Students (own profile and attendance).",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: {
              scopeImpact: 9,
              timeCostImpact: 6,
              dependencyImpact: 9,
              urgency: 8,
            },
            factorRationales: {
              scopeImpact: "Core portal access matrix across Admins, Faculty, and Students.",
              timeCostImpact: "Role middleware and scoped authorization checks.",
              dependencyImpact: "Protects class rosters and attendance data.",
              urgency: "Launch-critical security baseline.",
            },
            evidence: [
              {
                sourceType: BRIEF_B_COLLEGE.sourceType,
                sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                excerpt:
                  "1. Role-Based Permissions: The system must enforce role-based permissions across Admins, Faculty, and Students. Admins manage campus-wide settings, faculty can access only the course sections assigned to them, and students can view only their own profile and attendance.",
                locationHint: "Item 1",
                confidenceNote: "Explicitly defined three-role RBAC.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-2",
            title: "Student Records Management",
            description:
              "Office staff and admins create, update, and search student records (student ID, full name, department, enrollment status).",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: {
              scopeImpact: 8,
              timeCostImpact: 5,
              dependencyImpact: 8,
              urgency: 8,
            },
            factorRationales: {
              scopeImpact: "Core student roster CRUD.",
              timeCostImpact: "Standard forms and indexed search.",
              dependencyImpact: "Required for enrollment and attendance tracking.",
              urgency: "Needed before term attendance begins.",
            },
            evidence: [
              {
                sourceType: BRIEF_B_COLLEGE.sourceType,
                sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                excerpt:
                  "2. Student Records: Office staff and admins must be able to create, update, and search student records including student ID, full name, department, and enrollment status.",
                locationHint: "Item 2",
                confidenceNote: "Clear record fields, introduces Office staff.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-3",
            title: "Attendance Percentage Report Viewing",
            description:
              "Faculty and department coordinators view attendance percentage reports filtered by course section, date range, or student.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: {
              scopeImpact: 7,
              timeCostImpact: 5,
              dependencyImpact: 5,
              urgency: 6,
            },
            factorRationales: {
              scopeImpact: "Core filtered attendance reporting view.",
              timeCostImpact: "Aggregation queries and filter UI.",
              dependencyImpact: "Consumes marked attendance records.",
              urgency: "Important for term oversight.",
            },
            evidence: [
              {
                sourceType: BRIEF_B_COLLEGE.sourceType,
                sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                excerpt:
                  "4. Attendance Reports: Faculty and department coordinators must be able to view and export attendance percentage reports filtered by course section, date range, or student.",
                locationHint: "Item 4",
                confidenceNote: "Split report viewing capability.",
              },
            ],
            ambiguityNotes: null,
          },
        ],
        unclearRequirements: [
          {
            tempKey: "req-4",
            title: "Attendance Report Export",
            description:
              "Faculty and department coordinators export filtered attendance percentage reports in unspecified file formats.",
            category: "functional" as const,
            classification: "unclear" as const,
            importanceFactors: {
              scopeImpact: 5,
              timeCostImpact: 5,
              dependencyImpact: 4,
              urgency: 5,
            },
            factorRationales: {
              scopeImpact: "Secondary export capability on top of report views.",
              timeCostImpact: "File serialization once format is chosen.",
              dependencyImpact: "Depends on attendance percentage report view.",
              urgency: "Needed for administrative distribution.",
            },
            evidence: [
              {
                sourceType: BRIEF_B_COLLEGE.sourceType,
                sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                excerpt:
                  "4. Attendance Reports: Faculty and department coordinators must be able to view and export attendance percentage reports filtered by course section, date range, or student.",
                locationHint: "Item 4",
                confidenceNote: "Split export capability missing format.",
              },
            ],
            ambiguityNotes: "Export file formats (e.g., CSV, PDF, Excel) are unspecified.",
          },
        ],
        missingDecisions: [],
        clarificationQuestions: [],
      };

      const collegeStageB = {
        analysisSummary:
          "Core Admins/Faculty/Students RBAC remains confirmed; Student Records and Report Viewing/Export are unclear due to undefined Office staff and department coordinator permission scopes.",
        unresolvedImplementationDetails: [
          {
            requirementTempKey: "req-2",
            unresolvedDetail:
              "Role permissions and boundaries for 'Office staff' (absent from Item 1 RBAC) are undefined.",
            whyMaterial:
              "Access rules must clarify whether Office staff share Admin scope or are restricted strictly to student records.",
          },
          {
            requirementTempKey: "req-3",
            unresolvedDetail:
              "Role permissions and department-scoping rules for 'department coordinators' (absent from Item 1 RBAC) are undefined.",
            whyMaterial:
              "Authorization queries cannot tell whether department coordinators access only their department or all sections.",
          },
          {
            requirementTempKey: "req-4",
            unresolvedDetail:
              "Required export file formats (e.g., CSV, PDF, Excel) and 'department coordinators' permission scope are unspecified.",
            whyMaterial:
              "Export generators and authorization guards depend on concrete formats and role permissions.",
          },
        ],
        confirmedRequirements: [collegeStageA.confirmedRequirements[0]!],
        unclearRequirements: [
          {
            ...collegeStageA.confirmedRequirements[1]!,
            classification: "unclear" as const,
            ambiguityNotes:
              "Permissions for 'Office staff' are undefined in the RBAC specification.",
          },
          {
            ...collegeStageA.confirmedRequirements[2]!,
            classification: "unclear" as const,
            ambiguityNotes:
              "Access scope for 'department coordinators' is undefined in the RBAC specification.",
          },
          collegeStageA.unclearRequirements[0]!,
        ],
        missingDecisions: [],
        clarificationQuestions: [],
      };

      const collegeStageC = {
        analysisSummary:
          "Identified missing decisions for undefined Office staff and department coordinator permissions and report export formats.",
        missingDecisions: [
          {
            tempKey: "md-1",
            title: "Undefined Role Permissions for Office Staff and Department Coordinators",
            description:
              "Item 1 defines Admins, Faculty, and Students only, leaving Office staff and department coordinator boundaries unstated.",
            impactSummary:
              "Prevents accurate authorization guards on student records and department reports.",
            severity: "high" as const,
            relatedRequirementTempKeys: ["req-2", "req-3", "req-4"],
            suggestedQuestion:
              "What exact permissions and data scopes apply to Office staff and department coordinators?",
          },
          {
            tempKey: "md-2",
            title: "Attendance Report Export Formats",
            description:
              "Export formats for attendance percentage reports are unspecified.",
            impactSummary:
              "Blocks selecting file generation libraries and acceptance tests.",
            severity: "medium" as const,
            relatedRequirementTempKeys: ["req-4"],
            suggestedQuestion:
              "Which export formats (CSV, PDF, Excel) are required for attendance reports?",
          },
        ],
        clarificationQuestions: [
          {
            tempKey: "cq-1",
            question:
              "What permissions and campus/department scope boundaries apply to Office staff and department coordinators compared to Admins and Faculty?",
            context:
              "Both roles appear in Items 2 and 4 without appearing in the Item 1 RBAC list.",
            recipientRole: "Campus Administrator",
            targetMissingDecisionTempKey: "md-1",
            targetRequirementTempKey: "req-2",
          },
          {
            tempKey: "cq-2",
            question:
              "Which file formats (e.g., CSV, PDF, Excel) must attendance percentage report exports support?",
            context: "Report export formats are unspecified in Item 4.",
            recipientRole: "Campus Administrator",
            targetMissingDecisionTempKey: "md-2",
            targetRequirementTempKey: "req-4",
          },
        ],
      };

      let callIdx = 0;
      mockSdkGenerateContent.mockImplementation(async () => {
        callIdx += 1;
        if (callIdx === 1) return { text: JSON.stringify(collegeStageA) };
        if (callIdx === 2) return { text: JSON.stringify(collegeStageB) };
        return { text: JSON.stringify(collegeStageC) };
      });

      const result = await analyzeRequirements({
        projectId: PROJECT_ID,
        projectName: BRIEF_B_COLLEGE.projectName,
        sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
        sourceType: BRIEF_B_COLLEGE.sourceType,
        sourceText: BRIEF_B_COLLEGE.sourceText,
      });

      // Primary RBAC req-1 remains confirmed (ordinary RBAC stays functional, not over-downgraded).
      expect(
        result.structuredOutput.confirmedRequirements.map((r) => r.tempKey),
      ).toEqual(["req-1"]);
      expect(
        result.structuredOutput.confirmedRequirements[0]?.category,
      ).toBe("functional");

      // Only req-2, req-3, req-4 affected by undefined roles / missing export format are downgraded.
      expect(
        result.structuredOutput.unclearRequirements.map((r) => r.tempKey),
      ).toEqual(["req-2", "req-3", "req-4"]);

      // Split report view vs export keeps valid verbatim excerpts and distinct tempKey references.
      expect(result.requirements).toHaveLength(4);
      expect(result.missingDecisions).toHaveLength(2);
      expect(
        result.clarificationQuestions.find((q) => q.tempKey === "cq-2")
          ?.targetRequirementTempKey,
      ).toBe("req-4");
    });

    it("enforces factorRationales in Gemini schemas, provides safe fallback when absent, deduplicates restated ambiguityNotes, and splits E-commerce discovery behaviors cleanly", async () => {
      // 1. Verify Gemini JSON schemas require factorRationales and all 4 factor rationale keys.
      const confirmedReqSchema = (
        AI_ANALYSIS_STRUCTURED_OUTPUT_JSON_SCHEMA.properties
          ?.confirmedRequirements?.items as {
          required?: string[];
          properties?: Record<string, { required?: string[] }>;
        }
      );
      expect(confirmedReqSchema.required).toContain("factorRationales");
      expect(confirmedReqSchema.properties?.factorRationales?.required).toEqual([
        "scopeImpact",
        "timeCostImpact",
        "dependencyImpact",
        "urgency",
      ]);

      const stageBConfirmedSchema = (
        AI_CLASSIFICATION_STAGE_JSON_SCHEMA.properties?.confirmedRequirements
          ?.items as {
          required?: string[];
        }
      );
      expect(stageBConfirmedSchema.required).toContain("factorRationales");

      // 2. Verify mergeAmbiguityNotes deduplicates near-identical restatements while retaining genuinely distinct details.
      const normalized = validateAndNormalizeStageBClassification(
        aiClassificationStageOutputSchema.parse({
          analysisSummary:
            "Audited E-commerce split browsing/search and shipping delivery rules.",
          unresolvedImplementationDetails: [
            {
              requirementTempKey: "req-4",
              unresolvedDetail:
                "The specific delivery regions, rate tiers, and quantitative shipping rules are unspecified.",
              whyMaterial:
                "Checkout cannot compute shipping totals without regional rates.",
            },
            {
              requirementTempKey: "req-4",
              unresolvedDetail:
                "Carrier service integrations for fast shipping remain undecided.",
              whyMaterial:
                "Fulfillment SLA depends on chosen shipping carrier.",
            },
          ],
          confirmedRequirements: [
            {
              tempKey: "req-1",
              title: "Browse Products by Category",
              description: "Shoppers browse products by category.",
              category: "functional",
              classification: "confirmed",
              importanceFactors: {
                scopeImpact: 70,
                timeCostImpact: 40,
                dependencyImpact: 60,
                urgency: 80,
              },
              evidence: [
                {
                  sourceType: BRIEF_A_ECOMMERCE.sourceType,
                  sourceLabel: BRIEF_A_ECOMMERCE.sourceLabel,
                  excerpt:
                    "On the storefront, shoppers need to browse products by category and search the catalog by product name or keyword.",
                  locationHint: null,
                  confidenceNote: "Atomic split 1.",
                },
              ],
              ambiguityNotes: null,
            },
            {
              tempKey: "req-2",
              title: "Keyword Product Search",
              description: "Shoppers search the catalog by product name or keyword.",
              category: "functional",
              classification: "confirmed",
              importanceFactors: {
                scopeImpact: 7,
                timeCostImpact: 5,
                dependencyImpact: 6,
                urgency: 8,
              },
              factorRationales: {
                scopeImpact: "Direct catalog search capability.",
                timeCostImpact: "Indexed query endpoint and UI input.",
                dependencyImpact: "Depends on catalog schema.",
                urgency: "Core storefront discovery.",
              },
              evidence: [
                {
                  sourceType: BRIEF_A_ECOMMERCE.sourceType,
                  sourceLabel: BRIEF_A_ECOMMERCE.sourceLabel,
                  excerpt:
                    "On the storefront, shoppers need to browse products by category and search the catalog by product name or keyword.",
                  locationHint: null,
                  confidenceNote: "Atomic split 2.",
                },
              ],
              ambiguityNotes: null,
            },
          ],
          unclearRequirements: [
            {
              tempKey: "req-4",
              title: "Shipping and Delivery Rules",
              description:
                "Provide fast shipping and reasonable delivery options with regions and rules undecided.",
              category: "functional",
              classification: "unclear",
              importanceFactors: {
                scopeImpact: 70,
                timeCostImpact: 60,
                dependencyImpact: 70,
                urgency: 70,
              },
              evidence: [
                {
                  sourceType: BRIEF_A_ECOMMERCE.sourceType,
                  sourceLabel: BRIEF_A_ECOMMERCE.sourceLabel,
                  excerpt:
                    "For delivery, we want fast shipping and reasonable delivery options depending on the order, though we still need to work out delivery rules and regions later.",
                  locationHint: null,
                  confidenceNote: "Explicitly deferred regions and rules.",
                },
              ],
              ambiguityNotes:
                "Delivery regions, rate tiers, and shipping rules are unspecified.",
            },
          ],
          missingDecisions: [],
          clarificationQuestions: [],
        }),
      );

      const mergedShippingNotes =
        normalized.unclearRequirements[0]?.ambiguityNotes ?? "";
      // Near-identical first note should NOT appear twice, while distinct carrier integration note IS kept.
      expect(
        mergedShippingNotes.match(/shipping rules/gi) ?? [],
      ).toHaveLength(1);
      expect(mergedShippingNotes).toContain("Carrier service integrations");

      // 3. Full pipeline fallback check: legacy payloads missing factorRationales get deterministic fallback
      //    and never duplicate ambiguityNotes into importance.rationale.
      const ecommerceStageA = {
        analysisSummary: "Split category browsing, keyword search, and shipping rules.",
        confirmedRequirements: normalized.confirmedRequirements,
        unclearRequirements: normalized.unclearRequirements,
        missingDecisions: [],
        clarificationQuestions: [],
      };
      const ecommerceStageB = {
        ...ecommerceStageA,
        unresolvedImplementationDetails: [
          {
            requirementTempKey: "req-4",
            unresolvedDetail:
              "Delivery regions, rate tiers, and shipping rules are unspecified.",
            whyMaterial: "Required for checkout rate calculations.",
          },
        ],
      };
      const ecommerceStageC = {
        analysisSummary: "Shipping regions and rates remain open.",
        missingDecisions: [
          {
            tempKey: "md-1",
            title: "Delivery Regions and Shipping Rules",
            description: "Supported delivery regions and rate rules are undetermined.",
            impactSummary: "Blocks checkout shipping calculations.",
            severity: "medium" as const,
            relatedRequirementTempKeys: ["req-4"],
            suggestedQuestion:
              "Which delivery regions and shipping rate rules must be supported?",
          },
        ],
        clarificationQuestions: [
          {
            tempKey: "cq-1",
            question:
              "Which geographic delivery regions and rate rules apply at checkout?",
            context: "Shipping rules and regions are pending.",
            recipientRole: "Client",
            targetMissingDecisionTempKey: "md-1",
            targetRequirementTempKey: "req-4",
          },
        ],
      };

      let idx = 0;
      mockSdkGenerateContent.mockImplementation(async () => {
        idx += 1;
        if (idx === 1) return { text: JSON.stringify(ecommerceStageA) };
        if (idx === 2) return { text: JSON.stringify(ecommerceStageB) };
        return { text: JSON.stringify(ecommerceStageC) };
      });

      const res = await analyzeRequirements({
        projectId: PROJECT_ID,
        projectName: BRIEF_A_ECOMMERCE.projectName,
        sourceLabel: BRIEF_A_ECOMMERCE.sourceLabel,
        sourceType: BRIEF_A_ECOMMERCE.sourceType,
        sourceText: BRIEF_A_ECOMMERCE.sourceText,
      });

      const req1MissingRationales = res.requirements.find(
        (r) => r.tempKey === "req-1",
      )!;
      const req2WithRationales = res.requirements.find(
        (r) => r.tempKey === "req-2",
      )!;
      const req4UnclearMissingRationales = res.requirements.find(
        (r) => r.tempKey === "req-4",
      )!;

      expect(req1MissingRationales.requirement.importance.rationale).toBe(
        "Weighted score 61.00/100 (high): Scope 70/100, Time/Cost 40/100, Dependency 60/100, Urgency 80/100.",
      );
      expect(req2WithRationales.requirement.importance.rationale).toContain(
        "Direct catalog search capability.",
      );
      expect(
        req4UnclearMissingRationales.requirement.importance.rationale,
      ).toBe(
        "Weighted score 67.50/100 (high): Scope 70/100, Time/Cost 60/100, Dependency 70/100, Urgency 70/100.",
      );
      expect(
        req4UnclearMissingRationales.requirement.importance.rationale,
      ).not.toContain("Delivery regions");
      expect(res.requirements.map((r) => r.tempKey)).toEqual([
        "req-1",
        "req-2",
        "req-4",
      ]);
    });
  });

  describe("Milestone 6D.1 targeted quality remediation protections", () => {
    it("reconciles final analysisSummary when Stage C expands, removes, or semantically swaps decisions even with zero Stage B downgrades and matching counts", async () => {
      const freelancerStageA = {
        analysisSummary: "Extracted Freelancer collaboration and uploads.",
        confirmedRequirements: [
          {
            tempKey: "req-1",
            title: "Client-Freelancer Direct Collaboration",
            description:
              "Clients collaborate directly with assigned freelancers in the project portal.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: {
              scopeImpact: 8,
              timeCostImpact: 5,
              dependencyImpact: 8,
              urgency: 8,
            },
            factorRationales: {
              scopeImpact: "Core collaborative workspace capability.",
              timeCostImpact: "Participant scoping and shared portal views.",
              dependencyImpact: "Enables workspace files and task tracking.",
              urgency: "Required for launch.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Founder: We need a clean project portal where our clients collaborate directly with assigned freelancers.",
                locationHint: "Turn 1",
                confidenceNote: "Explicit functional collaboration capability.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-2",
            title: "Project Workspace File Uploads",
            description:
              "Clients and freelancers upload design assets and project documents inside workspaces.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: {
              scopeImpact: 70,
              timeCostImpact: 50,
              dependencyImpact: 60,
              urgency: 70,
            },
            factorRationales: {
              scopeImpact: "Core artifact sharing capability.",
              timeCostImpact: "Upload validation and storage integration.",
              dependencyImpact: "Required before deliverable reviews.",
              urgency: "MVP collaboration flow.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Inside a project workspace, both clients and freelancers need to upload files such as design assets and project documents.",
                locationHint: "Turn 3",
                confidenceNote: "Explicit requirement.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-5",
            title: "Deliverable Submission for Client Review",
            description:
              "Freelancers submit completed task work for client review.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: {
              scopeImpact: 7,
              timeCostImpact: 5,
              dependencyImpact: 8,
              urgency: 8,
            },
            factorRationales: {
              scopeImpact: "Core review handoff step.",
              timeCostImpact: "Submission state and client review queue.",
              dependencyImpact: "Precedes client revisions and final sign-off.",
              urgency: "Launch-critical delivery flow.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Freelancers must be able to update their assigned task progress across standard statuses and submit work for client review.",
                locationHint: "Turn 6",
                confidenceNote: "Split deliverable submission step.",
              },
            ],
            ambiguityNotes: null,
          },
        ],
        unclearRequirements: [
          {
            tempKey: "req-4",
            title: "Freelancer Task Progress Updates",
            description:
              "Freelancers update assigned task progress across undefined 'standard statuses'.",
            category: "functional" as const,
            classification: "unclear" as const,
            importanceFactors: {
              scopeImpact: 8,
              timeCostImpact: 5,
              dependencyImpact: 7,
              urgency: 8,
            },
            factorRationales: {
              scopeImpact: "Core task lifecycle tracking.",
              timeCostImpact: "Status transitions and UI controls.",
              dependencyImpact: "Feeds review submission.",
              urgency: "Needed for MVP workflow.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Freelancers must be able to update their assigned task progress across standard statuses and submit work for client review.",
                locationHint: "Turn 6",
                confidenceNote: "Split status updates with undefined 'standard statuses'.",
              },
            ],
            ambiguityNotes: "Allowed 'standard statuses' are undefined.",
          },
        ],
        missingDecisions: [],
        clarificationQuestions: [],
      };

      // Stage B has ZERO normalization downgrades, only 1 provisional missing decision,
      // and writes stale summary prose claiming only a single file-retention decision.
      const freelancerStageB = {
        analysisSummary:
          "Confirmed Client-Freelancer Direct Collaboration, Project Workspace File Uploads, and Deliverable Submission for Client Review; Freelancer Task Progress Updates remain unclear. Additionally, a missing decision regarding file retention after project completion has been documented.",
        unresolvedImplementationDetails: [
          {
            requirementTempKey: "req-4",
            unresolvedDetail: "Allowed 'standard statuses' are undefined.",
            whyMaterial: "Workflow states must be explicit for implementation and testing.",
          },
        ],
        confirmedRequirements: freelancerStageA.confirmedRequirements,
        unclearRequirements: freelancerStageA.unclearRequirements,
        missingDecisions: [
          {
            tempKey: "md-1",
            title: "Post-Completion File Retention Policy",
            description:
              "Retention duration after project completion is undecided.",
            impactSummary: "Blocks automated storage archival policies.",
            severity: "medium" as const,
            relatedRequirementTempKeys: ["req-2"],
            suggestedQuestion:
              "How long should files be retained after a project completes?",
          },
        ],
        clarificationQuestions: [],
      };

      // Stage C expands missingDecisions to 3 separate decisions and 3 clarification questions.
      const freelancerStageC = {
        analysisSummary:
          "Identified 3 missing decisions covering task statuses, post-completion file retention, and workflow ownership.",
        missingDecisions: [
          {
            tempKey: "md-1",
            title: "Task Progress Status Values and Transitions",
            description:
              "Allowed status enum and transition rules for 'standard statuses' are unspecified.",
            impactSummary: "Blocks workflow state machine implementation.",
            severity: "high" as const,
            relatedRequirementTempKeys: ["req-4"],
            suggestedQuestion:
              "Which exact task statuses and transitions should the portal support?",
          },
          {
            tempKey: "md-2",
            title: "Post-Completion File Retention Policy",
            description:
              "Retention duration after project completion is undecided.",
            impactSummary: "Blocks storage lifecycle management.",
            severity: "medium" as const,
            relatedRequirementTempKeys: ["req-2"],
            suggestedQuestion:
              "How long should uploaded files be kept after a project finishes?",
          },
          {
            tempKey: "md-3",
            title: "Freelancer Assignment, Task Creation, and Sign-Off Ownership",
            description:
              "Workflow ownership for assigning freelancers, creating/assigning tasks, and recording final client sign-off is unstated.",
            impactSummary: "Leaves actor authorization boundaries incomplete.",
            severity: "high" as const,
            relatedRequirementTempKeys: ["req-1", "req-4", "req-5"],
            suggestedQuestion:
              "Who assigns freelancers and tasks, and what defines final client sign-off?",
          },
        ],
        clarificationQuestions: [
          {
            tempKey: "cq-1",
            question:
              "Which exact status values and valid state transitions must task updates support?",
            context: "Stage B flagged undefined 'standard statuses'.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-1",
            targetRequirementTempKey: "req-4",
          },
          {
            tempKey: "cq-2",
            question:
              "How long should uploaded project files be kept after a project finishes?",
            context: "Retention period is unspecified.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-2",
            targetRequirementTempKey: "req-2",
          },
          {
            tempKey: "cq-3",
            question:
              "Who assigns freelancers and tasks, and how is final client deliverable sign-off confirmed?",
            context: "Actor ownership across project setup and sign-off is unstated.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-3",
            targetRequirementTempKey: "req-5",
          },
        ],
      };

      let callCount = 0;
      mockSdkGenerateContent.mockImplementation(async () => {
        callCount += 1;
        if (callCount === 1) return { text: JSON.stringify(freelancerStageA) };
        if (callCount === 2) return { text: JSON.stringify(freelancerStageB) };
        return { text: JSON.stringify(freelancerStageC) };
      });

      const result = await analyzeRequirements({
        projectId: PROJECT_ID,
        projectName: BRIEF_C_FREELANCER.projectName,
        sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
        sourceType: BRIEF_C_FREELANCER.sourceType,
        sourceText: BRIEF_C_FREELANCER.sourceText,
      });

      // Even with 0 Stage B normalization downgrades, final summary must NOT retain Stage B's stale single-decision text.
      expect(result.analysisSummary).not.toContain(
        "a missing decision regarding file retention after project completion has been documented",
      );
      expect(result.analysisSummary).toContain("Confirmed requirements (3):");
      expect(result.analysisSummary).toContain(
        "Client-Freelancer Direct Collaboration",
      );
      expect(result.analysisSummary).toContain(
        "Requirements needing clarification (1): Freelancer Task Progress Updates.",
      );
      expect(result.analysisSummary).toContain("Missing decisions (3):");
      expect(result.analysisSummary).toContain(
        "Task Progress Status Values and Transitions",
      );
      expect(result.analysisSummary).toContain(
        "Freelancer Assignment, Task Creation, and Sign-Off Ownership",
      );
      expect(result.analysisSummary).toContain("Clarification questions (3):");
      expect(result.analysisSummary).toContain(
        "Who assigns freelancers and tasks, and how is final client deliverable sign-off confirmed?",
      );

      // Direct Decision 1 check: equal counts (1 === 1) with semantically swapped decision or inconsistent summary text MUST still regenerate!
      const swappedDecisionSummary = resolveFinalAnalysisSummary({
        stageBAnalysisSummary:
          "Confirmed requirements: Client-Freelancer Direct Collaboration. Requirements needing clarification: Freelancer Task Progress Updates. Missing decisions (1): Post-Completion File Retention Policy. Clarification questions (1): How long should files be retained?",
        stageASummaries: ["Stage A"],
        stageCAnalysisSummary: "Stage C",
        confirmedRequirements: [freelancerStageA.confirmedRequirements[0]!],
        unclearRequirements: freelancerStageA.unclearRequirements,
        missingDecisions: [
          {
            tempKey: "md-1",
            title: "Workspace File Upload Limits and Formats",
            description:
              "Accepted file formats, max upload size, and storage quotas are unspecified.",
            impactSummary: "Blocks upload validation.",
            severity: "medium",
            relatedRequirementTempKeys: ["req-2"],
            suggestedQuestion: "What file formats and size limits apply?",
          },
        ],
        clarificationQuestions: [
          {
            tempKey: "cq-1",
            question: "What upload formats and max file size limits apply?",
            context: "Upload constraints missing.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-1",
            targetRequirementTempKey: "req-2",
          },
        ],
        stageBMissingDecisions: freelancerStageB.missingDecisions,
        stageBClarificationQuestions: [
          {
            tempKey: "cq-1",
            question: "How long should files be retained?",
            context: "Retention missing.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-1",
            targetRequirementTempKey: "req-2",
          },
        ],
        downgradedRequirementTempKeys: [],
      });

      expect(swappedDecisionSummary).not.toContain("Post-Completion File Retention");
      expect(swappedDecisionSummary).toContain(
        "Missing decisions (1): Workspace File Upload Limits and Formats.",
      );
      expect(swappedDecisionSummary).toContain(
        "Clarification questions (1): What upload formats and max file size limits apply?",
      );

      // Even when Stage B & C decisions match cleanly, stale summary prose omitting canonical clarification questions triggers deterministic generation.
      const incompleteProseSummary = resolveFinalAnalysisSummary({
        stageBAnalysisSummary:
          "Confirmed Client-Freelancer Direct Collaboration; Freelancer Task Progress Updates remain unclear due to missing status decision.",
        stageASummaries: ["Stage A"],
        stageCAnalysisSummary: "Stage C",
        confirmedRequirements: [freelancerStageA.confirmedRequirements[0]!],
        unclearRequirements: freelancerStageA.unclearRequirements,
        missingDecisions: freelancerStageB.missingDecisions,
        clarificationQuestions: [
          {
            tempKey: "cq-1",
            question: "How long should uploaded project files be kept?",
            context: "Retention missing.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-1",
            targetRequirementTempKey: "req-2",
          },
        ],
        stageBMissingDecisions: freelancerStageB.missingDecisions,
        stageBClarificationQuestions: [
          {
            tempKey: "cq-1",
            question: "How long should uploaded project files be kept?",
            context: "Retention missing.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-1",
            targetRequirementTempKey: "req-2",
          },
        ],
        downgradedRequirementTempKeys: [],
      });

      expect(incompleteProseSummary).toContain("Clarification questions (1):");
      expect(incompleteProseSummary).toContain("Missing decisions (1):");

      // When Stage C resolves/removes Stage B's provisional decision (1 -> 0), stale Stage B text is replaced.
      const removedDecisionSummary = resolveFinalAnalysisSummary({
        stageBAnalysisSummary:
          "Confirmed Client-Freelancer Direct Collaboration. Missing decisions (1): Post-Completion File Retention Policy.",
        stageASummaries: ["Stage A"],
        stageCAnalysisSummary: "Stage C resolved provisional decision.",
        confirmedRequirements: [freelancerStageA.confirmedRequirements[0]!],
        unclearRequirements: [],
        missingDecisions: [],
        clarificationQuestions: [],
        stageBMissingDecisions: freelancerStageB.missingDecisions,
        stageBClarificationQuestions: [],
        downgradedRequirementTempKeys: [],
      });
      expect(removedDecisionSummary).not.toContain("Post-Completion File Retention Policy");
      expect(removedDecisionSummary).toContain("Missing decisions (0): none.");

      // When Stage B & C match cleanly AND Stage B prose accurately reflects all canonical entities, preserve Stage B prose.
      const consistentProse =
        "Confirmed Client-Freelancer Direct Collaboration; zero unclear or missing decisions remain.";
      const preservedSummary = resolveFinalAnalysisSummary({
        stageBAnalysisSummary: consistentProse,
        stageASummaries: ["Stage A"],
        stageCAnalysisSummary: "All clear.",
        confirmedRequirements: [freelancerStageA.confirmedRequirements[0]!],
        unclearRequirements: [],
        missingDecisions: [],
        clarificationQuestions: [],
        stageBMissingDecisions: [],
        stageBClarificationQuestions: [],
        downgradedRequirementTempKeys: [],
      });
      expect(preservedSummary).toBe(consistentProse);
    });

    it("keeps unrelated Stage C decisions separate across requirements while supporting shared root causes referencing multiple requirements", async () => {
      const collegeStageA = {
        analysisSummary:
          "Extracted College RBAC, student records, report viewing, report export, and low-attendance notifications.",
        confirmedRequirements: [
          {
            tempKey: "req-1",
            title: "Core Role-Based Permissions",
            description:
              "Enforce permissions across Admins, Faculty, and Students.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: {
              scopeImpact: 9,
              timeCostImpact: 6,
              dependencyImpact: 9,
              urgency: 8,
            },
            factorRationales: {
              scopeImpact: "Core access boundaries.",
              timeCostImpact: "Auth middleware and role checks.",
              dependencyImpact: "Foundational security gate.",
              urgency: "Launch-critical.",
            },
            evidence: [
              {
                sourceType: BRIEF_B_COLLEGE.sourceType,
                sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                excerpt:
                  "1. Role-Based Permissions: The system must enforce role-based permissions across Admins, Faculty, and Students. Admins manage campus-wide settings, faculty can access only the course sections assigned to them, and students can view only their own profile and attendance.",
                locationHint: "Item 1",
                confidenceNote: "Explicit RBAC definition.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-2",
            title: "Student Records Management",
            description:
              "Office staff and admins create, update, and search student records.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: {
              scopeImpact: 8,
              timeCostImpact: 5,
              dependencyImpact: 8,
              urgency: 8,
            },
            factorRationales: {
              scopeImpact: "Core student roster CRUD.",
              timeCostImpact: "Forms and search filters.",
              dependencyImpact: "Feeds attendance tracking.",
              urgency: "Needed before rollout.",
            },
            evidence: [
              {
                sourceType: BRIEF_B_COLLEGE.sourceType,
                sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                excerpt:
                  "2. Student Records: Office staff and admins must be able to create, update, and search student records including student ID, full name, department, and enrollment status.",
                locationHint: "Item 2",
                confidenceNote: "Mentions Office staff.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-3",
            title: "Attendance Percentage Report Viewing",
            description:
              "Faculty and department coordinators view filtered attendance percentage reports.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: {
              scopeImpact: 7,
              timeCostImpact: 5,
              dependencyImpact: 5,
              urgency: 6,
            },
            factorRationales: {
              scopeImpact: "Core filtered reporting view.",
              timeCostImpact: "Aggregation queries and filters.",
              dependencyImpact: "Reads attendance entries.",
              urgency: "Needed for term oversight.",
            },
            evidence: [
              {
                sourceType: BRIEF_B_COLLEGE.sourceType,
                sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                excerpt:
                  "4. Attendance Reports: Faculty and department coordinators must be able to view and export attendance percentage reports filtered by course section, date range, or student.",
                locationHint: "Item 4",
                confidenceNote: "Split report viewing capability.",
              },
            ],
            ambiguityNotes: null,
          },
        ],
        unclearRequirements: [
          {
            tempKey: "req-4",
            title: "Attendance Report Export",
            description:
              "Faculty and department coordinators export filtered attendance reports in unspecified formats.",
            category: "functional" as const,
            classification: "unclear" as const,
            importanceFactors: {
              scopeImpact: 5,
              timeCostImpact: 5,
              dependencyImpact: 4,
              urgency: 5,
            },
            factorRationales: {
              scopeImpact: "Secondary export feature.",
              timeCostImpact: "Serialization per chosen format.",
              dependencyImpact: "Depends on report filters.",
              urgency: "Important for admin workflows.",
            },
            evidence: [
              {
                sourceType: BRIEF_B_COLLEGE.sourceType,
                sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                excerpt:
                  "4. Attendance Reports: Faculty and department coordinators must be able to view and export attendance percentage reports filtered by course section, date range, or student.",
                locationHint: "Item 4",
                confidenceNote: "Split export capability missing format.",
              },
            ],
            ambiguityNotes: "Required export file formats are unspecified.",
          },
          {
            tempKey: "req-6",
            title: "Low Attendance Notification Alerts",
            description:
              "Send notifications to students when attendance drops below an unstated percentage via an unstated channel.",
            category: "functional" as const,
            classification: "unclear" as const,
            importanceFactors: {
              scopeImpact: 6,
              timeCostImpact: 5,
              dependencyImpact: 4,
              urgency: 6,
            },
            factorRationales: {
              scopeImpact: "Automated student outreach.",
              timeCostImpact: "Threshold evaluator and delivery channel integration.",
              dependencyImpact: "Depends on computed attendance rate.",
              urgency: "Key retention alert.",
            },
            evidence: [
              {
                sourceType: BRIEF_B_COLLEGE.sourceType,
                sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                excerpt:
                  "6. Attendance Alerts: Students whose attendance drops below expected standing need to be notified early, but we have not decided the notification mechanism or channel yet.",
                locationHint: "Item 6",
                confidenceNote: "Unresolved threshold and channel.",
              },
            ],
            ambiguityNotes:
              "Low-attendance threshold percentage and notification delivery channel are undecided.",
          },
        ],
        missingDecisions: [],
        clarificationQuestions: [],
      };

      const collegeStageB = {
        analysisSummary:
          "Confirmed core RBAC; Student Records, Report Viewing, Report Export, and Low Attendance Alerts remain unclear.",
        unresolvedImplementationDetails: [
          {
            requirementTempKey: "req-2",
            unresolvedDetail: "Permissions for 'Office staff' are undefined in RBAC.",
            whyMaterial: "Authorization scope cannot be guessed.",
          },
          {
            requirementTempKey: "req-3",
            unresolvedDetail:
              "Department-level access scope for 'department coordinators' is undefined in RBAC.",
            whyMaterial: "Authorization filtering cannot be guessed.",
          },
          {
            requirementTempKey: "req-4",
            unresolvedDetail:
              "Required export file formats and department coordinator permission boundaries are undefined.",
            whyMaterial: "Format serializers and access checks depend on explicit specification.",
          },
          {
            requirementTempKey: "req-6",
            unresolvedDetail:
              "Attendance percentage alert threshold and delivery channel are undecided.",
            whyMaterial: "Alert trigger logic and delivery integration cannot be implemented.",
          },
        ],
        confirmedRequirements: [collegeStageA.confirmedRequirements[0]!],
        unclearRequirements: [
          {
            ...collegeStageA.confirmedRequirements[1]!,
            classification: "unclear" as const,
            ambiguityNotes: "Permissions for 'Office staff' are undefined in RBAC.",
          },
          {
            ...collegeStageA.confirmedRequirements[2]!,
            classification: "unclear" as const,
            ambiguityNotes:
              "Access scope for 'department coordinators' is undefined in RBAC.",
          },
          ...collegeStageA.unclearRequirements,
        ],
        missingDecisions: [],
        clarificationQuestions: [],
      };

      const collegeStageC = {
        analysisSummary:
          "Separated export formats from alert configuration while consolidating shared undefined-role RBAC boundary.",
        missingDecisions: [
          {
            tempKey: "md-1",
            title: "Undefined Role Permissions for Office Staff and Department Coordinators",
            description:
              "Item 1 defines Admins, Faculty, and Students only, leaving Office staff and department coordinator permissions unstated across Items 2 and 4.",
            impactSummary: "Blocks authorization guards on records and reports.",
            severity: "high" as const,
            relatedRequirementTempKeys: ["req-2", "req-3", "req-4"],
            suggestedQuestion:
              "What exact permissions and department scope apply to Office staff and department coordinators?",
          },
          {
            tempKey: "md-2",
            title: "Attendance Report Export File Formats",
            description:
              "Required file format(s) (e.g., CSV, PDF, Excel) for exported attendance reports are unspecified.",
            impactSummary: "Blocks report export serializer implementation.",
            severity: "medium" as const,
            relatedRequirementTempKeys: ["req-4"],
            suggestedQuestion:
              "Which export file formats must attendance percentage reports support?",
          },
          {
            tempKey: "md-3",
            title: "Low Attendance Alert Threshold and Delivery Channel",
            description:
              "Required percentage threshold and notification delivery channel (email, SMS, or in-app) are undecided.",
            impactSummary: "Blocks trigger computation and messaging integration.",
            severity: "high" as const,
            relatedRequirementTempKeys: ["req-6"],
            suggestedQuestion:
              "What attendance threshold triggers an alert and which channel(s) should deliver it?",
          },
        ],
        clarificationQuestions: [
          {
            tempKey: "cq-1",
            question:
              "What permissions and department scope boundaries apply to Office staff and department coordinators?",
            context: "Both unmapped roles appear outside the Item 1 RBAC definition.",
            recipientRole: "Campus Administrator",
            targetMissingDecisionTempKey: "md-1",
            targetRequirementTempKey: "req-2",
          },
          {
            tempKey: "cq-2",
            question:
              "Which file formats (e.g., CSV, PDF, Excel) must attendance percentage report exports support?",
            context: "Export formats are omitted from Item 4.",
            recipientRole: "Campus Administrator",
            targetMissingDecisionTempKey: "md-2",
            targetRequirementTempKey: "req-4",
          },
          {
            tempKey: "cq-3",
            question:
              "What attendance percentage threshold triggers student warnings and should notifications use email, SMS, or in-app?",
            context: "Both threshold and channel are unresolved in Item 6.",
            recipientRole: "Campus Administrator",
            targetMissingDecisionTempKey: "md-3",
            targetRequirementTempKey: "req-6",
          },
        ],
      };

      let callCount = 0;
      mockSdkGenerateContent.mockImplementation(async () => {
        callCount += 1;
        if (callCount === 1) return { text: JSON.stringify(collegeStageA) };
        if (callCount === 2) return { text: JSON.stringify(collegeStageB) };
        return { text: JSON.stringify(collegeStageC) };
      });

      const result = await analyzeRequirements({
        projectId: PROJECT_ID,
        projectName: BRIEF_B_COLLEGE.projectName,
        sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
        sourceType: BRIEF_B_COLLEGE.sourceType,
        sourceText: BRIEF_B_COLLEGE.sourceText,
      });

      // Shared root cause (md-1) cleanly preserves multiple relatedRequirementTempKeys (> 1).
      const sharedRoleDecision = result.missingDecisions.find(
        (d) => d.tempKey === "md-1",
      )!;
      expect(sharedRoleDecision.relatedRequirementTempKeys).toEqual([
        "req-2",
        "req-3",
        "req-4",
      ]);

      // Unrelated decisions (export format md-2 vs alert threshold/channel md-3) remain separate.
      expect(result.missingDecisions.map((d) => d.tempKey)).toEqual([
        "md-1",
        "md-2",
        "md-3",
      ]);
      expect(
        result.clarificationQuestions.find((q) => q.tempKey === "cq-2"),
      ).toMatchObject({
        targetMissingDecisionTempKey: "md-2",
        targetRequirementTempKey: "req-4",
      });
      expect(
        result.clarificationQuestions.find((q) => q.tempKey === "cq-3"),
      ).toMatchObject({
        targetMissingDecisionTempKey: "md-3",
        targetRequirementTempKey: "req-6",
      });

      // Upload constraint synonym phrasing must stay separate from archival retention limit phrasing.
      const fileGovDedup = deduplicateMissingDecisions(
        [
          {
            tempKey: "md-1",
            title: "Accepted File Extensions and Max Size Capacity",
            description:
              "Upload validation extensions and workspace storage quota restrictions are unspecified.",
            impactSummary: "Blocks upload validation.",
            severity: "medium",
            relatedRequirementTempKeys: ["req-2"],
            suggestedQuestion: "Which file extensions, max size, and storage quota apply?",
          },
          {
            tempKey: "md-2",
            title: "Post-Completion File Archival Retention Limit",
            description:
              "Duration to keep workspace files after project completion is undefined.",
            impactSummary: "Blocks archival cleanup rules.",
            severity: "medium",
            relatedRequirementTempKeys: ["req-2"],
            suggestedQuestion: "How long should files be retained after completion?",
          },
        ],
        [],
      );
      expect(fileGovDedup.missingDecisions).toHaveLength(2);
    });

    it("deduplicates paraphrased ambiguity restatements across status, coordinator/export, approval/window, revision, and alert patterns without collapsing distinct aspects", () => {
      const normalized = validateAndNormalizeStageBClassification(
        aiClassificationStageOutputSchema.parse({
          analysisSummary: "Audited ambiguity note deduplication.",
          unresolvedImplementationDetails: [
            {
              requirementTempKey: "req-1",
              unresolvedDetail: "Order statuses and exact lifecycle states are undefined.",
              whyMaterial: "Blocks checkout order state machine.",
            },
            {
              requirementTempKey: "req-2",
              unresolvedDetail:
                "Task progress statuses ('standard statuses') and valid state transitions remain unspecified.",
              whyMaterial: "Blocks task progress state machine.",
            },
            {
              requirementTempKey: "req-3",
              unresolvedDetail:
                "The boundary between 'normal revision' and 'out-of-scope rework' and maximum revision count are unspecified.",
              whyMaterial: "Blocks revision workflow limits.",
            },
            {
              requirementTempKey: "req-4",
              unresolvedDetail:
                "Required export formats and department coordinator permission boundaries are undefined.",
              whyMaterial: "Blocks export format serializers and role checks.",
            },
            {
              requirementTempKey: "req-5",
              unresolvedDetail:
                "Who approves retroactive attendance corrections and the allowed late-edit timeframe remain unspecified.",
              whyMaterial: "Blocks retroactive edit workflow.",
            },
            {
              requirementTempKey: "req-6",
              unresolvedDetail:
                "Low-attendance alert threshold rule and delivery channel are unspecified.",
              whyMaterial: "Blocks alert trigger and notification transport.",
            },
            {
              requirementTempKey: "req-7",
              unresolvedDetail: "Accepted file formats are unspecified.",
              whyMaterial: "Blocks MIME allowlist.",
            },
            {
              requirementTempKey: "req-7",
              unresolvedDetail: "Maximum upload file size is unspecified.",
              whyMaterial: "Blocks size cap enforcement.",
            },
          ],
          confirmedRequirements: [],
          unclearRequirements: [
            {
              tempKey: "req-1",
              title: "Order Status Tracking",
              description: "Track order statuses.",
              category: "functional",
              classification: "unclear",
              importanceFactors: { scopeImpact: 7, timeCostImpact: 5, dependencyImpact: 6, urgency: 7 },
              factorRationales: {
                scopeImpact: "Core order visibility.",
                timeCostImpact: "Status state machine.",
                dependencyImpact: "Depends on checkout.",
                urgency: "MVP.",
              },
              evidence: [
                {
                  sourceType: BRIEF_A_ECOMMERCE.sourceType,
                  sourceLabel: BRIEF_A_ECOMMERCE.sourceLabel,
                  excerpt:
                    "Customers must complete online payment during checkout before an order is confirmed, although we have not chosen an online payment provider yet.",
                  locationHint: "Paragraph 3",
                  confidenceNote: "Full deferral sentence excerpt.",
                },
              ],
              ambiguityNotes:
                "The actual allowed order statuses and state transitions are not defined in the source material.",
            },
            {
              tempKey: "req-2",
              title: "Task Progress Updates",
              description: "Update assigned task progress.",
              category: "functional",
              classification: "unclear",
              importanceFactors: { scopeImpact: 7, timeCostImpact: 5, dependencyImpact: 6, urgency: 7 },
              evidence: [
                {
                  sourceType: BRIEF_C_FREELANCER.sourceType,
                  sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                  excerpt:
                    "Freelancers must be able to update their assigned task progress across standard statuses and submit work for client review.",
                  locationHint: "Turn 6",
                  confidenceNote: "Task status sentence.",
                },
              ],
              ambiguityNotes:
                "Allowed status list and transitions for 'standard statuses' are not defined.",
            },
            {
              tempKey: "req-3",
              title: "Revision Boundaries",
              description: "Client revisions before sign-off.",
              category: "functional",
              classification: "unclear",
              importanceFactors: { scopeImpact: 6, timeCostImpact: 5, dependencyImpact: 5, urgency: 6 },
              evidence: [
                {
                  sourceType: BRIEF_C_FREELANCER.sourceType,
                  sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                  excerpt:
                    "For revisions, clients should get a fair revision cycle on deliverables before final sign-off, though what counts as a normal revision versus out-of-scope rework still feels fuzzy.",
                  locationHint: "Turn 7",
                  confidenceNote: "Revisions sentence.",
                },
              ],
              ambiguityNotes:
                "Criteria separating a 'normal revision' from 'out-of-scope rework' and revision cycle caps are undefined.",
            },
            {
              tempKey: "req-4",
              title: "Attendance Report Export",
              description: "Export attendance reports.",
              category: "functional",
              classification: "unclear",
              importanceFactors: { scopeImpact: 5, timeCostImpact: 5, dependencyImpact: 4, urgency: 5 },
              evidence: [
                {
                  sourceType: BRIEF_B_COLLEGE.sourceType,
                  sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                  excerpt:
                    "4. Attendance Reports: Faculty and department coordinators must be able to view and export attendance percentage reports filtered by course section, date range, or student.",
                  locationHint: "Item 4",
                  confidenceNote: "Report export sentence.",
                },
              ],
              ambiguityNotes:
                "Export file formats (e.g., CSV, PDF, Excel) and 'department coordinators' access scope are unspecified.",
            },
            {
              tempKey: "req-5",
              title: "Late Attendance Correction",
              description: "Retroactive attendance edits.",
              category: "functional",
              classification: "unclear",
              importanceFactors: { scopeImpact: 5, timeCostImpact: 4, dependencyImpact: 4, urgency: 5 },
              evidence: [
                {
                  sourceType: BRIEF_B_COLLEGE.sourceType,
                  sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                  excerpt:
                    "5. Attendance Corrections: Sometimes faculty need to correct an attendance entry after class if a student arrived late or was marked wrong, though the college has not decided who must approve corrections or how late edits are allowed.",
                  locationHint: "Item 5",
                  confidenceNote: "Corrections sentence.",
                },
              ],
              ambiguityNotes:
                "Late-edit cutoff window and exact approval workflow for retroactive changes are undefined.",
            },
            {
              tempKey: "req-6",
              title: "Low Attendance Alerts",
              description: "Notify students below threshold.",
              category: "functional",
              classification: "unclear",
              importanceFactors: { scopeImpact: 6, timeCostImpact: 5, dependencyImpact: 4, urgency: 6 },
              evidence: [
                {
                  sourceType: BRIEF_B_COLLEGE.sourceType,
                  sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                  excerpt:
                    "6. Attendance Alerts: Students whose attendance drops below expected standing need to be notified early, but we have not decided the notification mechanism or channel yet.",
                  locationHint: "Item 6",
                  confidenceNote: "Notifications sentence.",
                },
              ],
              ambiguityNotes:
                "Exact attendance percentage threshold and notification delivery channel are not defined.",
            },
            {
              tempKey: "req-7",
              title: "Project Workspace File Uploads",
              description: "Upload workspace assets and documents.",
              category: "functional",
              classification: "unclear",
              importanceFactors: { scopeImpact: 7, timeCostImpact: 5, dependencyImpact: 6, urgency: 7 },
              evidence: [
                {
                  sourceType: BRIEF_C_FREELANCER.sourceType,
                  sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                  excerpt:
                    "Inside a project workspace, both clients and freelancers need to upload files such as design assets and project documents.",
                  locationHint: "Turn 3",
                  confidenceNote: "Uploads sentence.",
                },
              ],
              ambiguityNotes: "Accepted file formats are unspecified.",
            },
          ],
          missingDecisions: [],
          clarificationQuestions: [],
        }),
      );

      const notesByKey = new Map(
        normalized.unclearRequirements.map((r) => [r.tempKey, r.ambiguityNotes ?? ""]),
      );

      // Each of the 6 paraphrased pairs must collapse into a single concise note without duplicating "undefined"/"unspecified".
      expect(notesByKey.get("req-1")!.match(/status/gi)!.length).toBeLessThanOrEqual(2);
      expect(notesByKey.get("req-1")).not.toContain("lifecycle states are undefined");

      expect(notesByKey.get("req-2")).not.toMatch(/not defined.*unspecified/i);
      expect(notesByKey.get("req-3")).not.toMatch(/undefined.*unspecified/i);
      expect(notesByKey.get("req-4")).toContain("CSV, PDF, Excel");
      expect(notesByKey.get("req-4")).not.toMatch(/unspecified.*undefined/i);
      expect(notesByKey.get("req-5")).not.toMatch(/undefined.*unspecified/i);
      expect(notesByKey.get("req-6")).not.toMatch(/not defined.*unspecified/i);

      // Distinct upload constraints (accepted formats vs max file size) MUST remain both preserved!
      expect(notesByKey.get("req-7")).toContain("Accepted file formats are unspecified.");
      expect(notesByKey.get("req-7")).toContain("Maximum upload file size is unspecified.");
    });

    it("enforces req-2 upload-constraint downgrade, keeps explicit project creation confirmed under materiality guard, splits Freelancer workflows cleanly, and preserves factor rationales", async () => {
      const freelancerStageA = {
        analysisSummary:
          "Extracted client-freelancer collaboration, explicit project creation, workspace file uploads, task progress updates, and deliverable submission.",
        confirmedRequirements: [
          {
            tempKey: "req-1",
            title: "Client-Freelancer Direct Collaboration",
            description:
              "Clients collaborate directly with assigned freelancers inside the project portal.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: {
              scopeImpact: 8,
              timeCostImpact: 5,
              dependencyImpact: 8,
              urgency: 8,
            },
            factorRationales: {
              scopeImpact: "Core collaborative portal framing.",
              timeCostImpact: "Workspace participant roles and shared views.",
              dependencyImpact: "Prerequisite for files and task workflows.",
              urgency: "Launch foundation.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Founder: We need a clean project portal where our clients collaborate directly with assigned freelancers.",
                locationHint: "Turn 1",
                confidenceNote: "Functional collaboration need extracted from opening line.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-2",
            title: "Project Workspace File Uploads",
            description:
              "Both clients and freelancers upload files such as design assets and project documents.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: {
              scopeImpact: 70,
              timeCostImpact: 50,
              dependencyImpact: 60,
              urgency: 70,
            },
            factorRationales: {
              scopeImpact: "Shared project artifact exchange.",
              timeCostImpact: "Upload pipeline and storage handlers.",
              dependencyImpact: "Supports deliverable reviews.",
              urgency: "Core MVP workspace action.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Founder: Inside a project workspace, both clients and freelancers need to upload files such as design assets and project documents.",
                locationHint: "Turn 3",
                confidenceNote: "Explicitly stated capability.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-3",
            title: "Client Project Creation",
            description:
              "Clients create new projects with a project title, brief description, and overall target deadline.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: {
              scopeImpact: 8,
              timeCostImpact: 4,
              dependencyImpact: 9,
              urgency: 9,
            },
            factorRationales: {
              scopeImpact: "Entry point for every workspace.",
              timeCostImpact: "Standard form and workspace persistence.",
              dependencyImpact: "All files, discussions, and tasks belong to a project.",
              urgency: "Launch blocker.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Founder: Clients must be able to create a new project with a project title, brief description, and overall target deadline.",
                locationHint: "Turn 2",
                confidenceNote: "Explicit fields specified.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-5",
            title: "Deliverable Submission for Client Review",
            description:
              "Freelancers submit completed task deliverables for client review.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: {
              scopeImpact: 7,
              timeCostImpact: 5,
              dependencyImpact: 8,
              urgency: 8,
            },
            factorRationales: {
              scopeImpact: "Connects execution to review handoff.",
              timeCostImpact: "Submission event and review state.",
              dependencyImpact: "Feeds revisions and final sign-off.",
              urgency: "Required for client acceptance.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Founder: Freelancers must be able to update their assigned task progress across standard statuses and submit work for client review.",
                locationHint: "Turn 6",
                confidenceNote: "Split atomic submission step.",
              },
            ],
            ambiguityNotes: null,
          },
        ],
        unclearRequirements: [
          {
            tempKey: "req-4",
            title: "Freelancer Task Progress Updates",
            description:
              "Freelancers update assigned task progress across undefined 'standard statuses'.",
            category: "functional" as const,
            classification: "unclear" as const,
            importanceFactors: {
              scopeImpact: 8,
              timeCostImpact: 5,
              dependencyImpact: 7,
              urgency: 8,
            },
            factorRationales: {
              scopeImpact: "Core task tracking capability.",
              timeCostImpact: "Workflow transitions.",
              dependencyImpact: "Precedes client submission.",
              urgency: "MVP operational flow.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Founder: Freelancers must be able to update their assigned task progress across standard statuses and submit work for client review.",
                locationHint: "Turn 6",
                confidenceNote: "Split atomic status step.",
              },
            ],
            ambiguityNotes: "Allowed 'standard statuses' are undefined.",
          },
        ],
        missingDecisions: [],
        clarificationQuestions: [],
      };

      // Stage B leaves req-2 inside confirmedRequirements by mistake, yet flags req-2 inside unresolvedImplementationDetails!
      // Deterministic Stage B normalization MUST downgrade req-2 -> unclear while leaving req-3 confirmed (materiality guard).
      const freelancerStageB = {
        analysisSummary: "All except req-4 confirmed (stale before normalization).",
        unresolvedImplementationDetails: [
          {
            requirementTempKey: "req-2",
            unresolvedDetail:
              "Accepted file formats, maximum file size, and workspace storage quota limits are unspecified.",
            whyMaterial:
              "Developers and QA cannot implement upload allowlists or bucket size caps without limits.",
          },
          {
            requirementTempKey: "req-4",
            unresolvedDetail:
              "Allowed status enum values and state transitions for 'standard statuses' are undefined.",
            whyMaterial:
              "State machine transitions cannot be built without explicit allowed values.",
          },
        ],
        confirmedRequirements: freelancerStageA.confirmedRequirements,
        unclearRequirements: freelancerStageA.unclearRequirements,
        missingDecisions: [],
        clarificationQuestions: [],
      };

      const freelancerStageC = {
        analysisSummary: "Captured upload constraints, retention, task statuses, and ownership decisions.",
        missingDecisions: [
          {
            tempKey: "md-1",
            title: "Project Upload File Formats, Max Size, and Storage Limits",
            description:
              "Accepted upload formats, maximum file size, and per-project storage limits are unspecified.",
            impactSummary: "Blocks upload validation and quota enforcement.",
            severity: "medium" as const,
            relatedRequirementTempKeys: ["req-2"],
            suggestedQuestion:
              "What file formats, max upload size, and storage quota limits apply to workspace uploads?",
          },
          {
            tempKey: "md-2",
            title: "Post-Completion File Retention Policy",
            description:
              "Duration for retaining uploaded files after project completion is undecided.",
            impactSummary: "Blocks archival and deletion jobs.",
            severity: "medium" as const,
            relatedRequirementTempKeys: ["req-2"],
            suggestedQuestion:
              "How long should uploaded project files be kept after completion?",
          },
          {
            tempKey: "md-3",
            title: "Task Status Values and Transitions",
            description:
              "Exact allowed status values for 'standard statuses' are undefined.",
            impactSummary: "Blocks task progress state machine.",
            severity: "high" as const,
            relatedRequirementTempKeys: ["req-4"],
            suggestedQuestion:
              "Which exact task statuses and valid transitions must be supported?",
          },
          {
            tempKey: "md-4",
            title: "Workflow Ownership for Freelancer Assignment, Task Creation, and Sign-Off",
            description:
              "Which roles assign freelancers, create/assign tasks, and grant final client sign-off is unstated.",
            impactSummary: "Leaves end-to-end actor permissions ambiguous.",
            severity: "high" as const,
            relatedRequirementTempKeys: ["req-1", "req-4", "req-5"],
            suggestedQuestion:
              "Who assigns freelancers and tasks, and how is final client sign-off confirmed?",
          },
        ],
        clarificationQuestions: [
          {
            tempKey: "cq-1",
            question:
              "What file formats, maximum file size, and workspace storage limits apply to uploads?",
            context: "Upload validation constraints are missing from Turn 3.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-1",
            targetRequirementTempKey: "req-2",
          },
          {
            tempKey: "cq-2",
            question:
              "How long should uploaded files be kept after a project finishes?",
            context: "File-retention duration is explicitly undecided in Turn 8.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-2",
            targetRequirementTempKey: "req-2",
          },
          {
            tempKey: "cq-3",
            question:
              "Which exact status values and transitions should govern freelancer task updates?",
            context: "Turn 6 mentions 'standard statuses' without listing values.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-3",
            targetRequirementTempKey: "req-4",
          },
          {
            tempKey: "cq-4",
            question:
              "Who assigns freelancers and tasks, and what defines final client deliverable sign-off?",
            context: "Actor handoffs across setup and review need explicit ownership.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-4",
            targetRequirementTempKey: "req-5",
          },
        ],
      };

      let idx = 0;
      mockSdkGenerateContent.mockImplementation(async () => {
        idx += 1;
        if (idx === 1) return { text: JSON.stringify(freelancerStageA) };
        if (idx === 2) return { text: JSON.stringify(freelancerStageB) };
        return { text: JSON.stringify(freelancerStageC) };
      });

      const result = await analyzeRequirements({
        projectId: PROJECT_ID,
        projectName: BRIEF_C_FREELANCER.projectName,
        sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
        sourceType: BRIEF_C_FREELANCER.sourceType,
        sourceText: BRIEF_C_FREELANCER.sourceText,
      });

      // Deterministic normalization downgraded req-2 -> unclear while req-1, req-3, req-5 remained confirmed.
      expect(
        result.structuredOutput.confirmedRequirements.map((r) => r.tempKey),
      ).toEqual(["req-1", "req-3", "req-5"]);
      expect(
        result.structuredOutput.unclearRequirements.map((r) => r.tempKey),
      ).toEqual(["req-2", "req-4"]);

      // Prompt versions in modelMetadata reflect active prompt constants cleanly.
      expect(result.structuredOutput.modelMetadata?.promptVersion).toBe(
        `${EXTRACTION_PROMPT_VERSION}+${CLASSIFICATION_PROMPT_VERSION}+${MISSING_INFO_PROMPT_VERSION}`,
      );

      // req-2 carries upload-constraint ambiguityNotes cleanly separated from its factor-derived importance rationale.
      const req2Draft = result.requirements.find((r) => r.tempKey === "req-2")!;
      expect(req2Draft.requirement.classification).toBe("unclear");
      expect(req2Draft.requirement.approvalStatus).toBe("pending");
      expect(req2Draft.requirement.importance.rationale).toContain(
        "Shared project artifact exchange.",
      );
      expect(req2Draft.requirement.importance.rationale).not.toContain(
        "storage quota limits",
      );
      // 70*0.4 + 50*0.25 + 60*0.25 + 70*0.1 = 28 + 12.5 + 15 + 7 = 62.5 (high)
      expect(req2Draft.requirement.importance.weightedScore).toBe(62.5);
      expect(req2Draft.requirement.importance.priorityBand).toBe("high");

      // Upload constraints (md-1) & post-completion retention (md-2) stay separate even when both link req-2.
      expect(result.missingDecisions.map((d) => d.tempKey)).toEqual([
        "md-1",
        "md-2",
        "md-3",
        "md-4",
      ]);

      // Reconciled final summary accurately reflects all final buckets, decisions, and clarification questions.
      expect(result.analysisSummary).toContain("Confirmed requirements (3):");
      expect(result.analysisSummary).toContain(
        "Requirements needing clarification (2): Project Workspace File Uploads; Freelancer Task Progress Updates.",
      );
      expect(result.analysisSummary).toContain("Missing decisions (4):");
      expect(result.analysisSummary).toContain("Clarification questions (4):");
    });
  });

  describe("Milestone 6D.2 regression protections and Stage C->B conflict reconciliation", () => {
    it("enforces Stage C propertyOrdering, verifies actual Freelancer collaboration/workflow/ownership MDs & CQs, separates uploads from retention, and splits task progress vs deliverable submission", async () => {
      // 1. Property ordering enforces structured audits before summary prose (without guaranteeing completeness on its own).
      expect(AI_MISSING_INFO_STAGE_JSON_SCHEMA.propertyOrdering).toEqual([
        "unresolvedImplementationDetails",
        "missingDecisions",
        "clarificationQuestions",
        "analysisSummary",
      ]);

      const freelancerStageA = {
        analysisSummary:
          "Extracted Paragraph 1 collaboration, project creation, uploads, discussions, task deadlines, split task progress vs deliverable submission, and revision cycle.",
        confirmedRequirements: [
          {
            tempKey: "req-1",
            title: "Direct Client-Freelancer Workspace Collaboration",
            description:
              "Clients collaborate directly with assigned freelancers inside the project portal.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: { scopeImpact: 8, timeCostImpact: 5, dependencyImpact: 8, urgency: 8 },
            factorRationales: {
              scopeImpact: "Core collaborative workspace capability.",
              timeCostImpact: "Role-scoped portal workspace access.",
              dependencyImpact: "Prerequisite for shared uploads, tasks, and reviews.",
              urgency: "Launch foundation.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Founder: We need a clean project portal where our clients collaborate directly with assigned freelancers.",
                locationHint: "Turn 1",
                confidenceNote: "Functional collaboration extracted despite 'clean' modifier.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-2",
            title: "Client Project Creation",
            description:
              "Clients create new projects with a title, brief description, and overall target deadline.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: { scopeImpact: 8, timeCostImpact: 4, dependencyImpact: 9, urgency: 9 },
            factorRationales: {
              scopeImpact: "Creates root project container.",
              timeCostImpact: "CRUD form and persistence.",
              dependencyImpact: "Parent for workspaces, tasks, files, and discussions.",
              urgency: "Launch blocker.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Founder: Clients must be able to create a new project with a project title, brief description, and overall target deadline.",
                locationHint: "Turn 2",
                confidenceNote: "Cohesive project creation.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-3",
            title: "Project Workspace File Uploads",
            description:
              "Clients and freelancers upload files such as design assets and project documents inside workspaces.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: { scopeImpact: 7, timeCostImpact: 6, dependencyImpact: 6, urgency: 6 },
            factorRationales: {
              scopeImpact: "Core asset exchange.",
              timeCostImpact: "Upload pipeline and storage handlers.",
              dependencyImpact: "Supports deliverable reviews.",
              urgency: "Needed for collaboration.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Founder: Inside a project workspace, both clients and freelancers need to upload files such as design assets and project documents.",
                locationHint: "Turn 3",
                confidenceNote: "Explicit upload capability.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-4",
            title: "Project Discussion Area",
            description:
              "Participants post threaded comments and reply to questions inside each project discussion area.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: { scopeImpact: 6, timeCostImpact: 5, dependencyImpact: 4, urgency: 5 },
            factorRationales: {
              scopeImpact: "Workspace communication channel.",
              timeCostImpact: "Threaded comment model and UI.",
              dependencyImpact: "Independent collaboration module.",
              urgency: "MVP.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Founder: Each project also needs a project discussion area where participants can post threaded comments and reply to questions.",
                locationHint: "Turn 4",
                confidenceNote: "Explicit discussion capability.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-5",
            title: "Task Deadlines and Due-Date Display",
            description:
              "Tasks support explicit deadlines and display upcoming or overdue due dates.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: { scopeImpact: 7, timeCostImpact: 4, dependencyImpact: 7, urgency: 7 },
            factorRationales: {
              scopeImpact: "Tracks task schedules.",
              timeCostImpact: "Date comparison and UI states.",
              dependencyImpact: "Supports task workflows.",
              urgency: "MVP.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Founder: Tasks inside each project must support explicit deadlines and display upcoming or overdue due dates.",
                locationHint: "Turn 5",
                confidenceNote: "Explicit deadline display.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-7",
            title: "Deliverable Submission for Client Review",
            description:
              "Freelancers submit completed task work for client review.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: { scopeImpact: 7, timeCostImpact: 5, dependencyImpact: 8, urgency: 8 },
            factorRationales: {
              scopeImpact: "Core execution-to-review handoff.",
              timeCostImpact: "Submission state and client queue trigger.",
              dependencyImpact: "Precedes client revisions and final sign-off.",
              urgency: "MVP critical.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Founder: Freelancers must be able to update their assigned task progress across standard statuses and submit work for client review.",
                locationHint: "Turn 6",
                confidenceNote: "Split atomic submission handoff.",
              },
            ],
            ambiguityNotes: null,
          },
        ],
        unclearRequirements: [
          {
            tempKey: "req-6",
            title: "Freelancer Task Progress Status Updates",
            description:
              "Freelancers update assigned task progress across undefined 'standard statuses'.",
            category: "functional" as const,
            classification: "unclear" as const,
            importanceFactors: { scopeImpact: 8, timeCostImpact: 5, dependencyImpact: 7, urgency: 8 },
            factorRationales: {
              scopeImpact: "Task progress tracking.",
              timeCostImpact: "Status transition rules.",
              dependencyImpact: "Feeds review submission.",
              urgency: "MVP.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Founder: Freelancers must be able to update their assigned task progress across standard statuses and submit work for client review.",
                locationHint: "Turn 6",
                confidenceNote: "Split atomic task status tracking.",
              },
            ],
            ambiguityNotes: "Allowed status list and transitions for 'standard statuses' are undefined.",
          },
          {
            tempKey: "req-8",
            title: "Deliverable Revision Cycle",
            description:
              "Clients get a fair revision cycle before final sign-off, with rework criteria undefined.",
            category: "functional" as const,
            classification: "unclear" as const,
            importanceFactors: { scopeImpact: 7, timeCostImpact: 6, dependencyImpact: 5, urgency: 6 },
            factorRationales: {
              scopeImpact: "Deliverable sign-off policy.",
              timeCostImpact: "Revision limits and rework checks.",
              dependencyImpact: "Gates project sign-off.",
              urgency: "Needed before commercial kickoff.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Founder: For revisions, clients should get a fair revision cycle on deliverables before final sign-off, though what counts as a normal revision versus out-of-scope rework still feels fuzzy.",
                locationHint: "Turn 7",
                confidenceNote: "Explicitly unclear boundary.",
              },
            ],
            ambiguityNotes: "Revision limits and normal revision vs out-of-scope rework rules are undecided.",
          },
        ],
        missingDecisions: [],
        clarificationQuestions: [],
      };

      const freelancerStageB = {
        ...freelancerStageA,
        analysisSummary: "Audited Freelancer collaboration, uploads, split progress vs submission, and revisions.",
        confirmedRequirements: freelancerStageA.confirmedRequirements.filter(
          (r) => r.tempKey !== "req-3",
        ),
        unclearRequirements: [
          {
            ...freelancerStageA.confirmedRequirements.find((r) => r.tempKey === "req-3")!,
            classification: "unclear" as const,
            ambiguityNotes:
              "Allowed file formats, maximum upload file size, and workspace storage quotas are unspecified.",
          },
          ...freelancerStageA.unclearRequirements,
        ],
        unresolvedImplementationDetails: [
          {
            requirementTempKey: "req-3",
            unresolvedDetail:
              "Allowed file formats, maximum upload file size, and workspace storage quotas are unspecified.",
            whyMaterial: "Required for upload validation and storage provisioning.",
          },
          {
            requirementTempKey: "req-6",
            unresolvedDetail: "Allowed status list and transitions for 'standard statuses' are undefined.",
            whyMaterial: "State machine cannot be implemented without explicit statuses.",
          },
          {
            requirementTempKey: "req-8",
            unresolvedDetail: "Revision limits and normal revision vs out-of-scope rework rules are undecided.",
            whyMaterial: "Revision workflow enforcement cannot be tested without criteria.",
          },
        ],
      };

      const freelancerStageC = {
        unresolvedImplementationDetails: [],
        missingDecisions: [
          {
            tempKey: "md-1",
            title: "Project Workspace Upload Formats, Max Size, and Storage Limits",
            description: "Accepted file formats, max upload size, and per-workspace quotas are unstated.",
            impactSummary: "Blocks upload validation and storage rules.",
            severity: "medium" as const,
            relatedRequirementTempKeys: ["req-3"],
            suggestedQuestion: "What file formats, max file size, and storage quotas apply?",
          },
          {
            tempKey: "md-2",
            title: "Post-Completion File Retention Policy",
            description: "How long workspace files are kept after project completion is undecided.",
            impactSummary: "Blocks archival and automated cleanup policies.",
            severity: "low" as const,
            relatedRequirementTempKeys: ["req-3"],
            suggestedQuestion: "How long should uploaded files be kept after project completion?",
          },
          {
            tempKey: "md-3",
            title: "Standard Task Progress Statuses and Transitions",
            description: "Exact status list and state transitions for 'standard statuses' are undefined.",
            impactSummary: "Blocks task state machine and QA transition checks.",
            severity: "high" as const,
            relatedRequirementTempKeys: ["req-6"],
            suggestedQuestion: "Which task status values and transitions are required?",
          },
          {
            tempKey: "md-4",
            title: "Deliverable Revision Limits and Rework Scope",
            description: "Limits distinguishing normal revisions from out-of-scope rework are undecided.",
            impactSummary: "Blocks revision workflow enforcement before sign-off.",
            severity: "medium" as const,
            relatedRequirementTempKeys: ["req-8"],
            suggestedQuestion: "How many revision cycles apply and what defines out-of-scope rework?",
          },
          {
            tempKey: "md-5",
            title: "Project Freelancer Assignment and Task Ownership",
            description: "Who assigns freelancers to projects and who creates/assigns tasks is unstated.",
            impactSummary: "Leaves project setup and task assignment permissions undefined.",
            severity: "high" as const,
            relatedRequirementTempKeys: ["req-1", "req-5"],
            suggestedQuestion: "Who can assign freelancers to projects and create/assign project tasks?",
          },
          {
            tempKey: "md-6",
            title: "Client Deliverable Review and Final Sign-Off Criteria",
            description: "Concrete review actions (approve, request revisions) and final sign-off authority are unstated.",
            impactSummary: "Leaves deliverable review closure flow undefined.",
            severity: "high" as const,
            relatedRequirementTempKeys: ["req-7", "req-8"],
            suggestedQuestion: "What actions can clients take during deliverable review and how is final sign-off confirmed?",
          },
        ],
        clarificationQuestions: [
          {
            tempKey: "cq-1",
            question: "What file formats, maximum upload size, and storage quotas apply to project uploads?",
            context: "Turn 3 gives examples without specifying validation limits.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-1",
            targetRequirementTempKey: "req-3",
          },
          {
            tempKey: "cq-2",
            question: "How long should uploaded files be kept after a project finishes?",
            context: "Turn 8 states file retention post-completion is undecided.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-2",
            targetRequirementTempKey: "req-3",
          },
          {
            tempKey: "cq-3",
            question: "Which exact status values and valid transitions comprise 'standard statuses'?",
            context: "Turn 6 leaves task progress status enums undefined.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-3",
            targetRequirementTempKey: "req-6",
          },
          {
            tempKey: "cq-4",
            question: "How many normal revision rounds are included and what marks out-of-scope rework?",
            context: "Turn 7 states revision cycle boundaries are fuzzy.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-4",
            targetRequirementTempKey: "req-8",
          },
          {
            tempKey: "cq-5",
            question: "Who assigns freelancers to a project, and who creates and assigns project tasks?",
            context: "Turns 1, 5, and 6 reference assigned freelancers and tasks without specifying assignment roles.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-5",
            targetRequirementTempKey: "req-1",
          },
          {
            tempKey: "cq-6",
            question: "What actions define client deliverable review and final sign-off completion?",
            context: "Turns 6 and 7 reference review submission and final sign-off without defining acceptance workflow states.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-6",
            targetRequirementTempKey: "req-7",
          },
        ],
        analysisSummary:
          "Documented 6 missing decisions and 6 targeted clarifications covering upload limits, retention, task statuses, revision scope, assignment ownership, and client sign-off.",
      };

      let idx = 0;
      mockSdkGenerateContent.mockImplementation(async () => {
        idx += 1;
        if (idx === 1) return { text: JSON.stringify(freelancerStageA) };
        if (idx === 2) return { text: JSON.stringify(freelancerStageB) };
        return { text: JSON.stringify(freelancerStageC) };
      });

      const result = await analyzeRequirements({
        projectId: PROJECT_ID,
        projectName: BRIEF_C_FREELANCER.projectName,
        sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
        sourceType: BRIEF_C_FREELANCER.sourceType,
        sourceText: BRIEF_C_FREELANCER.sourceText,
      });

      // Verify actual collaboration req + split task progress (req-6 unclear) vs deliverable submission (req-7 confirmed) without fabricating assignment requirements.
      expect(
        result.structuredOutput.confirmedRequirements.map((r) => r.tempKey),
      ).toEqual(["req-1", "req-2", "req-4", "req-5", "req-7"]);
      expect(
        result.structuredOutput.unclearRequirements.map((r) => r.tempKey),
      ).toEqual(["req-3", "req-6", "req-8"]);

      // Verify actual Stage C outputs (all 6 MDs & 6 CQs, separate uploads vs retention, ownership & sign-off emitted).
      expect(result.missingDecisions.map((d) => d.tempKey)).toEqual([
        "md-1",
        "md-2",
        "md-3",
        "md-4",
        "md-5",
        "md-6",
      ]);
      expect(result.clarificationQuestions).toHaveLength(6);
      expect(
        result.clarificationQuestions.every(
          (q) => q.targetMissingDecisionTempKey !== null && q.targetRequirementTempKey !== null,
        ),
      ).toBe(true);
      expect(result.analysisSummary).toContain("Missing decisions (6):");
      expect(result.analysisSummary).toContain("Clarification questions (6):");
    });

    it("prevents Stage C vs Stage B confirmed contradictions via deterministic reconciliation when needed without brittle keyword heuristics", async () => {
      const ecommerceStageA = {
        analysisSummary: "Extracted split Browse/Search, Checkout, Order History, Cart, Login, Admin Products, and Shipping.",
        confirmedRequirements: [
          {
            tempKey: "req-1",
            title: "Customer Registration and Login",
            description: "Customers register with email/password and log in to manage their profile.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: { scopeImpact: 7, timeCostImpact: 4, dependencyImpact: 7, urgency: 9 },
            factorRationales: { scopeImpact: "Auth.", timeCostImpact: "Std.", dependencyImpact: "Core.", urgency: "MVP." },
            evidence: [
              {
                sourceType: BRIEF_A_ECOMMERCE.sourceType,
                sourceLabel: BRIEF_A_ECOMMERCE.sourceLabel,
                excerpt:
                  "Customers must be able to register an account using an email address and password and log in to manage their profile.",
                locationHint: "Paragraph 1",
                confidenceNote: "Explicit.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-2",
            title: "Browse Products by Category",
            description: "Shoppers browse products by category.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: { scopeImpact: 7, timeCostImpact: 4, dependencyImpact: 6, urgency: 8 },
            factorRationales: { scopeImpact: "Discovery.", timeCostImpact: "Category filter.", dependencyImpact: "Catalog.", urgency: "MVP." },
            evidence: [
              {
                sourceType: BRIEF_A_ECOMMERCE.sourceType,
                sourceLabel: BRIEF_A_ECOMMERCE.sourceLabel,
                excerpt:
                  "On the storefront, shoppers need to browse products by category and search the catalog by product name or keyword.",
                locationHint: "Paragraph 2",
                confidenceNote: "Split browsing capability.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-3",
            title: "Search Catalog by Product Name or Keyword",
            description: "Shoppers search the catalog by product name or keyword.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: { scopeImpact: 7, timeCostImpact: 5, dependencyImpact: 6, urgency: 8 },
            factorRationales: { scopeImpact: "Search.", timeCostImpact: "Index.", dependencyImpact: "Catalog.", urgency: "MVP." },
            evidence: [
              {
                sourceType: BRIEF_A_ECOMMERCE.sourceType,
                sourceLabel: BRIEF_A_ECOMMERCE.sourceLabel,
                excerpt:
                  "On the storefront, shoppers need to browse products by category and search the catalog by product name or keyword.",
                locationHint: "Paragraph 2",
                confidenceNote: "Split search capability.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-6",
            title: "Order History and Status Tracking",
            description: "Logged-in customers view past orders and current order statuses.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: { scopeImpact: 6, timeCostImpact: 4, dependencyImpact: 4, urgency: 7 },
            factorRationales: { scopeImpact: "History.", timeCostImpact: "Queries.", dependencyImpact: "Orders.", urgency: "Post-purchase." },
            evidence: [
              {
                sourceType: BRIEF_A_ECOMMERCE.sourceType,
                sourceLabel: BRIEF_A_ECOMMERCE.sourceLabel,
                excerpt:
                  "Logged-in customers need an order history page showing their past orders and current order statuses.",
                locationHint: "Paragraph 5",
                confidenceNote: "Explicit view request with unenumerated statuses.",
              },
            ],
            ambiguityNotes: null,
          },
        ],
        unclearRequirements: [
          {
            tempKey: "req-5",
            title: "Online Payment During Checkout",
            description: "Customers pay online before order confirmation without a chosen payment provider.",
            category: "functional" as const,
            classification: "unclear" as const,
            importanceFactors: { scopeImpact: 9, timeCostImpact: 7, dependencyImpact: 9, urgency: 10 },
            factorRationales: { scopeImpact: "Revenue.", timeCostImpact: "Gateway.", dependencyImpact: "Orders.", urgency: "Blocker." },
            evidence: [
              {
                sourceType: BRIEF_A_ECOMMERCE.sourceType,
                sourceLabel: BRIEF_A_ECOMMERCE.sourceLabel,
                excerpt:
                  "Customers must complete online payment during checkout before an order is confirmed, although we have not chosen an online payment provider yet.",
                locationHint: "Paragraph 4",
                confidenceNote: "Full deferral sentence excerpt.",
              },
            ],
            ambiguityNotes: "Payment provider is unselected.",
          },
        ],
        missingDecisions: [],
        clarificationQuestions: [],
      };

      // Simulate Stage B missing req-6 (leaving Order History in confirmedRequirements)
      // while Stage C explicitly spots req-6's unenumerated order status enum in unresolvedImplementationDetails!
      const staleStageB = {
        ...ecommerceStageA,
        analysisSummary: "Customer login, browsing, search, and order history confirmed; payment unclear.",
        unresolvedImplementationDetails: [
          {
            requirementTempKey: "req-5",
            unresolvedDetail: "Online payment gateway provider is unselected.",
            whyMaterial: "Cannot implement gateway SDK or checkout confirmation.",
          },
        ],
      };

      const stageCDetectsConflict = {
        unresolvedImplementationDetails: [
          {
            requirementTempKey: "req-6",
            unresolvedDetail: "Allowed order status enum values and lifecycle state transitions are undefined in the source email.",
            whyMaterial: "Engineers cannot implement status badges, status filters, or transition state machines without explicit status values.",
          },
        ],
        missingDecisions: [
          {
            tempKey: "md-1",
            title: "Online Payment Gateway Selection",
            description: "No payment provider has been selected for checkout.",
            impactSummary: "Blocks payment integration.",
            severity: "critical" as const,
            relatedRequirementTempKeys: ["req-5"],
            suggestedQuestion: "Which online payment provider should be integrated?",
          },
          {
            tempKey: "md-2",
            title: "Order Status Enum Values and Lifecycle Transitions",
            description: "Allowed status values and valid transitions for order history tracking are undefined.",
            impactSummary: "Blocks order history display labels and status model.",
            severity: "medium" as const,
            relatedRequirementTempKeys: ["req-6"],
            suggestedQuestion: "What exact order statuses and transitions must be supported?",
          },
          {
            // Adjacent policy linked to a confirmed requirement (req-1) WITHOUT unresolvedImplementationDetails MUST NOT falsely downgrade req-1!
            tempKey: "md-3",
            title: "Optional Future Social Login Policy",
            description: "External future OAuth provider choice is separate from core email/password login.",
            impactSummary: "Future roadmap scope.",
            severity: "low" as const,
            relatedRequirementTempKeys: ["req-1"],
            suggestedQuestion: "Should social login providers be considered post-MVP?",
          },
        ],
        clarificationQuestions: [
          {
            tempKey: "cq-1",
            question: "Which online payment gateway provider should be integrated?",
            context: "Paragraph 4 states provider is unchosen.",
            recipientRole: "Store Owner",
            targetMissingDecisionTempKey: "md-1",
            targetRequirementTempKey: "req-5",
          },
          {
            tempKey: "cq-2",
            question: "What exact list of order status values and transitions should order history display?",
            context: "Paragraph 5 requests current order statuses without defining allowed status values.",
            recipientRole: "Store Owner",
            targetMissingDecisionTempKey: "md-2",
            targetRequirementTempKey: "req-6",
          },
          {
            tempKey: "cq-3",
            question: "Should optional future social login be planned post-MVP?",
            context: "External future login option relative to req-1.",
            recipientRole: "Store Owner",
            targetMissingDecisionTempKey: "md-3",
            targetRequirementTempKey: "req-1",
          },
        ],
        analysisSummary: "Flagged req-6 order statuses as a newly spotted blocker on a Stage B confirmed item.",
      };

      let callNum = 0;
      mockSdkGenerateContent.mockImplementation(async () => {
        callNum += 1;
        if (callNum === 1) return { text: JSON.stringify(ecommerceStageA) };
        if (callNum === 2) return { text: JSON.stringify(staleStageB) };
        return { text: JSON.stringify(stageCDetectsConflict) };
      });

      const reconciledResult = await analyzeRequirements({
        projectId: PROJECT_ID,
        projectName: BRIEF_A_ECOMMERCE.projectName,
        sourceLabel: BRIEF_A_ECOMMERCE.sourceLabel,
        sourceType: BRIEF_A_ECOMMERCE.sourceType,
        sourceText: BRIEF_A_ECOMMERCE.sourceText,
      });

      // Browse vs Search split preserved cleanly in confirmedRequirements; req-1 stays confirmed despite adjacent md-3!
      expect(
        reconciledResult.structuredOutput.confirmedRequirements.map((r) => r.tempKey),
      ).toEqual(["req-1", "req-2", "req-3"]);

      // Contradictory req-6 downgraded deterministically to unclear with Stage C unresolved detail!
      expect(
        reconciledResult.structuredOutput.unclearRequirements.map((r) => r.tempKey),
      ).toEqual(["req-5", "req-6"]);
      const reconciledReq6 = reconciledResult.structuredOutput.unclearRequirements.find(
        (r) => r.tempKey === "req-6",
      )!;
      expect(reconciledReq6.ambiguityNotes).toContain("Allowed order status enum values");

      // Reconciled summary never retains Stage B's contradictory "order history confirmed" wording!
      expect(reconciledResult.analysisSummary).not.toContain("order history confirmed");
      expect(reconciledResult.analysisSummary).toContain("Confirmed requirements (3):");
      expect(reconciledResult.analysisSummary).toContain(
        "Requirements needing clarification (2): Online Payment During Checkout; Order History and Status Tracking.",
      );
      expect(reconciledResult.analysisSummary).toContain("Missing decisions (3):");

      // Dangling requirementTempKey in Stage C unresolvedImplementationDetails must fail closed!
      let badCall = 0;
      mockSdkGenerateContent.mockReset();
      mockSdkGenerateContent.mockImplementation(async () => {
        badCall += 1;
        if (badCall === 1) return { text: JSON.stringify(ecommerceStageA) };
        if (badCall === 2) return { text: JSON.stringify(staleStageB) };
        return {
          text: JSON.stringify({
            ...stageCDetectsConflict,
            unresolvedImplementationDetails: [
              {
                requirementTempKey: "req-missing-999",
                unresolvedDetail: "Dangling ref",
                whyMaterial: "Should fail closed.",
              },
            ],
          }),
        };
      });

      await expect(
        analyzeRequirements({
          projectId: PROJECT_ID,
          projectName: BRIEF_A_ECOMMERCE.projectName,
          sourceLabel: BRIEF_A_ECOMMERCE.sourceLabel,
          sourceType: BRIEF_A_ECOMMERCE.sourceType,
          sourceText: BRIEF_A_ECOMMERCE.sourceText,
        }),
      ).rejects.toMatchObject({
        name: "GeminiGroundingError",
        issues: expect.arrayContaining([
          expect.objectContaining({
            code: "INVALID_UNRESOLVED_DETAIL_REQUIREMENT_REF",
            invalidReference: "req-missing-999",
          }),
        ]),
      });
    });

    it("preserves confirmed classification for explicitly enumerated attendance statuses while isolating undefined campus-wide settings, splitting report view vs export, and keeping shared RBAC vs alert decisions intact", async () => {
      const collegeStageA = {
        analysisSummary:
          "Extracted Core RBAC, isolated Admin Campus-Wide Settings, Student Records, explicit Faculty Attendance Entry, split Report Viewing vs Report Export, Corrections, and Drop Alerts.",
        confirmedRequirements: [
          {
            tempKey: "req-1",
            title: "Core Role-Based Permissions",
            description:
              "Enforce permissions across Admins, Faculty (assigned sections), and Students (own profile and attendance).",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: { scopeImpact: 9, timeCostImpact: 6, dependencyImpact: 9, urgency: 9 },
            factorRationales: { scopeImpact: "Auth.", timeCostImpact: "RBAC.", dependencyImpact: "Foundation.", urgency: "Critical." },
            evidence: [
              {
                sourceType: BRIEF_B_COLLEGE.sourceType,
                sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                excerpt:
                  "1. Role-Based Permissions: The system must enforce role-based permissions across Admins, Faculty, and Students. Admins manage campus-wide settings, faculty can access only the course sections assigned to them, and students can view only their own profile and attendance.",
                locationHint: "Item 1",
                confidenceNote: "Cohesive RBAC enforcement boundary.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-2",
            title: "Admin Campus-Wide Settings Management",
            description: "Admins manage undefined campus-wide settings.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: { scopeImpact: 6, timeCostImpact: 5, dependencyImpact: 5, urgency: 5 },
            factorRationales: { scopeImpact: "Admin settings.", timeCostImpact: "Settings UI.", dependencyImpact: "Portal config.", urgency: "Medium." },
            evidence: [
              {
                sourceType: BRIEF_B_COLLEGE.sourceType,
                sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                excerpt:
                  "1. Role-Based Permissions: The system must enforce role-based permissions across Admins, Faculty, and Students. Admins manage campus-wide settings, faculty can access only the course sections assigned to them, and students can view only their own profile and attendance.",
                locationHint: "Item 1",
                confidenceNote: "Isolated unspecified settings scope.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-3",
            title: "Faculty Daily Attendance Entry",
            description:
              "Faculty members log in, open assigned classes, and mark daily attendance (present, absent, or late) for enrolled students.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: { scopeImpact: 8, timeCostImpact: 5, dependencyImpact: 7, urgency: 8 },
            factorRationales: { scopeImpact: "Daily workflow.", timeCostImpact: "Class roster UI.", dependencyImpact: "Feeds reports.", urgency: "MVP." },
            evidence: [
              {
                sourceType: BRIEF_B_COLLEGE.sourceType,
                sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                excerpt:
                  "3. Faculty Access & Attendance Entry: Faculty members need to log in, open their assigned classes, and mark daily attendance (present, absent, or late) for enrolled students.",
                locationHint: "Item 3",
                confidenceNote: "Explicitly enumerated statuses: present, absent, or late.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-4",
            title: "Attendance Percentage Report Viewing and Filtering",
            description:
              "Faculty and department coordinators view attendance percentage reports filtered by course section, date range, or student.",
            category: "functional" as const,
            classification: "confirmed" as const,
            importanceFactors: { scopeImpact: 7, timeCostImpact: 5, dependencyImpact: 5, urgency: 6 },
            factorRationales: { scopeImpact: "Reporting.", timeCostImpact: "Filter queries.", dependencyImpact: "Attendance data.", urgency: "Important." },
            evidence: [
              {
                sourceType: BRIEF_B_COLLEGE.sourceType,
                sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                excerpt:
                  "4. Attendance Reports: Faculty and department coordinators must be able to view and export attendance percentage reports filtered by course section, date range, or student.",
                locationHint: "Item 4",
                confidenceNote: "Split report view/filter capability.",
              },
            ],
            ambiguityNotes: null,
          },
        ],
        unclearRequirements: [
          {
            tempKey: "req-5",
            title: "Attendance Report Export",
            description:
              "Faculty and department coordinators export filtered attendance percentage reports in unspecified formats.",
            category: "functional" as const,
            classification: "unclear" as const,
            importanceFactors: { scopeImpact: 5, timeCostImpact: 5, dependencyImpact: 4, urgency: 5 },
            factorRationales: { scopeImpact: "Export.", timeCostImpact: "Serialization.", dependencyImpact: "Reports.", urgency: "Medium." },
            evidence: [
              {
                sourceType: BRIEF_B_COLLEGE.sourceType,
                sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                excerpt:
                  "4. Attendance Reports: Faculty and department coordinators must be able to view and export attendance percentage reports filtered by course section, date range, or student.",
                locationHint: "Item 4",
                confidenceNote: "Split report export capability.",
              },
            ],
            ambiguityNotes: "Export file formats and department coordinator permission scope are unspecified.",
          },
          {
            tempKey: "req-6",
            title: "Attendance Drop Alerts",
            description:
              "Notify students when attendance drops below expected standing without specifying threshold or delivery channel.",
            category: "functional" as const,
            classification: "unclear" as const,
            importanceFactors: { scopeImpact: 6, timeCostImpact: 5, dependencyImpact: 4, urgency: 6 },
            factorRationales: { scopeImpact: "Retention alerts.", timeCostImpact: "Trigger & dispatch.", dependencyImpact: "Attendance rates.", urgency: "Medium." },
            evidence: [
              {
                sourceType: BRIEF_B_COLLEGE.sourceType,
                sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                excerpt:
                  "6. Attendance Alerts: Students whose attendance drops below expected standing need to be notified early, but we have not decided the notification mechanism or channel yet.",
                locationHint: "Item 6",
                confidenceNote: "Threshold and channel open.",
              },
            ],
            ambiguityNotes: "Alert threshold and notification channel are undecided.",
          },
        ],
        missingDecisions: [],
        clarificationQuestions: [],
      };

      const collegeStageB = {
        ...collegeStageA,
        analysisSummary:
          "Core RBAC and explicit Attendance Entry (present, absent, late) remain confirmed; campus-wide settings, report view coordinator scope, report export formats, and drop alerts are unclear.",
        unresolvedImplementationDetails: [
          {
            requirementTempKey: "req-2",
            unresolvedDetail: "Exact configurable parameters included in 'campus-wide settings' are undefined.",
            whyMaterial: "Admin configuration screens cannot be built without defined settings fields.",
          },
          {
            requirementTempKey: "req-4",
            unresolvedDetail: "Department coordinator access scope is undefined in the Item 1 RBAC rules.",
            whyMaterial: "Authorization filters depend on explicit coordinator scoping.",
          },
          {
            requirementTempKey: "req-5",
            unresolvedDetail: "Export file formats (e.g., CSV, PDF, Excel) and department coordinator permissions are unspecified.",
            whyMaterial: "Serializers and authorization checks depend on explicit specification.",
          },
          {
            requirementTempKey: "req-6",
            unresolvedDetail: "Triggering attendance threshold percentage and notification delivery channel are undecided.",
            whyMaterial: "Alert computation and delivery integration require concrete rules.",
          },
        ],
        confirmedRequirements: [collegeStageA.confirmedRequirements[0]!, collegeStageA.confirmedRequirements[2]!],
        unclearRequirements: [
          {
            ...collegeStageA.confirmedRequirements[1]!,
            classification: "unclear" as const,
            ambiguityNotes: "Exact configurable parameters included in 'campus-wide settings' are undefined.",
          },
          {
            ...collegeStageA.confirmedRequirements[3]!,
            classification: "unclear" as const,
            ambiguityNotes: "Department coordinator access scope is undefined in the Item 1 RBAC rules.",
          },
          ...collegeStageA.unclearRequirements,
        ],
      };

      const collegeStageC = {
        unresolvedImplementationDetails: [],
        missingDecisions: [
          {
            tempKey: "md-1",
            title: "Department Coordinator Role Permission Boundaries",
            description: "Coordinator scoping across course sections and reports is absent from Item 1 RBAC.",
            impactSummary: "Blocks role authorization on viewing and exporting reports.",
            severity: "high" as const,
            relatedRequirementTempKeys: ["req-1", "req-4", "req-5"],
            suggestedQuestion: "What exact permissions apply to department coordinators?",
          },
          {
            tempKey: "md-2",
            title: "Admin Campus-Wide Settings Scope",
            description: "The configurable features inside 'campus-wide settings' are unspecified.",
            impactSummary: "Blocks admin configuration page scope.",
            severity: "medium" as const,
            relatedRequirementTempKeys: ["req-2"],
            suggestedQuestion: "Which settings should admins configure under campus-wide settings?",
          },
          {
            tempKey: "md-3",
            title: "Attendance Report Export File Formats",
            description: "Required export file formats are unspecified.",
            impactSummary: "Blocks report export implementation.",
            severity: "medium" as const,
            relatedRequirementTempKeys: ["req-5"],
            suggestedQuestion: "Which file formats must report exports support?",
          },
          {
            tempKey: "md-4",
            title: "Low Attendance Alert Threshold and Notification Channel",
            description: "Expected standing threshold and delivery channel are undecided.",
            impactSummary: "Blocks alert trigger and notification transport.",
            severity: "medium" as const,
            relatedRequirementTempKeys: ["req-6"],
            suggestedQuestion: "What percentage threshold and delivery channel apply to attendance alerts?",
          },
        ],
        clarificationQuestions: [
          {
            tempKey: "cq-1",
            question: "What exact permissions and department scope apply to department coordinators?",
            context: "Role omitted from Item 1 RBAC.",
            recipientRole: "Administrator",
            targetMissingDecisionTempKey: "md-1",
            targetRequirementTempKey: "req-4",
          },
          {
            tempKey: "cq-2",
            question: "What system configurations are managed under Admin campus-wide settings?",
            context: "Item 1 mentions campus-wide settings without enumerating them.",
            recipientRole: "Administrator",
            targetMissingDecisionTempKey: "md-2",
            targetRequirementTempKey: "req-2",
          },
          {
            tempKey: "cq-3",
            question: "Which file formats (e.g., CSV, PDF, Excel) must attendance report exports support?",
            context: "Item 4 requests exports without naming file formats.",
            recipientRole: "Administrator",
            targetMissingDecisionTempKey: "md-3",
            targetRequirementTempKey: "req-5",
          },
          {
            tempKey: "cq-4",
            question: "What attendance threshold triggers an alert and via which channel (email, SMS, in-app)?",
            context: "Item 6 leaves both threshold and notification channel open.",
            recipientRole: "Administrator",
            targetMissingDecisionTempKey: "md-4",
            targetRequirementTempKey: "req-6",
          },
        ],
        analysisSummary:
          "Preserved Core RBAC and explicit attendance statuses; isolated campus-wide settings, split report viewing vs export, and kept export formats separate from alert configuration.",
      };

      let callNum = 0;
      mockSdkGenerateContent.mockImplementation(async () => {
        callNum += 1;
        if (callNum === 1) return { text: JSON.stringify(collegeStageA) };
        if (callNum === 2) return { text: JSON.stringify(collegeStageB) };
        return { text: JSON.stringify(collegeStageC) };
      });

      const result = await analyzeRequirements({
        projectId: PROJECT_ID,
        projectName: BRIEF_B_COLLEGE.projectName,
        sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
        sourceType: BRIEF_B_COLLEGE.sourceType,
        sourceText: BRIEF_B_COLLEGE.sourceText,
      });

      // Core RBAC (req-1) and explicitly enumerated daily attendance (req-3: present/absent/late) STAY confirmed!
      expect(
        result.structuredOutput.confirmedRequirements.map((r) => r.tempKey),
      ).toEqual(["req-1", "req-3"]);

      // Isolated settings (req-2), split report viewing (req-4) vs export (req-5), and alerts (req-6) are unclear.
      expect(
        result.structuredOutput.unclearRequirements.map((r) => r.tempKey),
      ).toEqual(["req-2", "req-4", "req-5", "req-6"]);

      // Shared RBAC decision retains multiple refs while export formats (md-3/cq-3) and alerts (md-4/cq-4) stay separate.
      expect(
        result.missingDecisions.find((d) => d.tempKey === "md-1")?.relatedRequirementTempKeys,
      ).toEqual(["req-1", "req-4", "req-5"]);
      expect(
        result.clarificationQuestions.find((q) => q.tempKey === "cq-3"),
      ).toMatchObject({
        targetMissingDecisionTempKey: "md-3",
        targetRequirementTempKey: "req-5",
      });
      expect(
        result.clarificationQuestions.find((q) => q.tempKey === "cq-4"),
      ).toMatchObject({
        targetMissingDecisionTempKey: "md-4",
        targetRequirementTempKey: "req-6",
      });
    });
  });

  describe("Milestone 6D.3 targeted remediation regressions", () => {
    it("extracts Paragraph 1 freelancer collaboration without fabricating policies and captures independent Stage C ownership decisions without 1:1 padding", async () => {
      const freelancerStageA = {
        analysisSummary:
          "Extracted Turn 1 client-freelancer collaboration alongside split task progress updates and deliverable submission.",
        confirmedRequirements: [
          {
            tempKey: "req-1",
            title: "Direct Client-Freelancer Project Collaboration",
            description:
              "Clients must be able to collaborate directly with assigned freelancers inside the project portal.",
            category: "functional",
            classification: "confirmed",
            importanceFactors: { scopeImpact: 9, timeCostImpact: 6, dependencyImpact: 8, urgency: 9 },
            factorRationales: {
              scopeImpact: "Defines core multi-actor collaboration across workspaces.",
              timeCostImpact: "Requires shared client-freelancer workspace access.",
              dependencyImpact: "Underpins file sharing, discussions, and review cycles.",
              urgency: "Launch-critical foundation.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Founder: We need a clean project portal where our clients collaborate directly with assigned freelancers.",
                locationHint: "Founder / Turn 1",
                confidenceNote: "Opening capability specifying direct client-freelancer collaboration.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-2",
            title: "Client Project Creation",
            description:
              "Clients must be able to create a new project with title, brief description, and overall target deadline.",
            category: "functional",
            classification: "confirmed",
            importanceFactors: { scopeImpact: 8, timeCostImpact: 4, dependencyImpact: 8, urgency: 8 },
            factorRationales: {
              scopeImpact: "Primary entry workflow.",
              timeCostImpact: "Standard form persistence.",
              dependencyImpact: "Prerequisite for workspace items.",
              urgency: "Launch-critical.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Founder: Clients must be able to create a new project with a project title, brief description, and overall target deadline.",
                locationHint: "Founder / Turn 2",
                confidenceNote: "Explicit client project creation fields.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-4",
            title: "Project Discussion Area",
            description:
              "Each project must provide a discussion area for posting threaded comments and replying to questions.",
            category: "functional",
            classification: "confirmed",
            importanceFactors: { scopeImpact: 6, timeCostImpact: 5, dependencyImpact: 4, urgency: 5 },
            factorRationales: {
              scopeImpact: "Project messaging.",
              timeCostImpact: "Threaded comment views.",
              dependencyImpact: "Supports collaboration.",
              urgency: "MVP.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Founder: Each project also needs a project discussion area where participants can post threaded comments and reply to questions.",
                locationHint: "Founder / Turn 4",
                confidenceNote: "Clear communication capability with no open decision gaps.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-5",
            title: "Task Deadlines and Overdue Display",
            description:
              "Tasks inside each project must support explicit deadlines and display upcoming or overdue due dates.",
            category: "functional",
            classification: "confirmed",
            importanceFactors: { scopeImpact: 7, timeCostImpact: 5, dependencyImpact: 6, urgency: 7 },
            factorRationales: {
              scopeImpact: "Core task tracking.",
              timeCostImpact: "Date badges and filtering.",
              dependencyImpact: "Supports progress updates.",
              urgency: "High.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Founder: Tasks inside each project must support explicit deadlines and display upcoming or overdue due dates.",
                locationHint: "Founder / Turn 5",
                confidenceNote: "Explicit deadline and status-badge display.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-7",
            title: "Deliverable Submission for Client Review",
            description: "Freelancers must be able to submit completed work for client review.",
            category: "functional",
            classification: "confirmed",
            importanceFactors: { scopeImpact: 7, timeCostImpact: 4, dependencyImpact: 7, urgency: 7 },
            factorRationales: {
              scopeImpact: "Handoff into client review.",
              timeCostImpact: "Submission state action.",
              dependencyImpact: "Precedes client sign-off.",
              urgency: "Core MVP workflow.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Founder: Freelancers must be able to update their assigned task progress across standard statuses and submit work for client review.",
                locationHint: "Founder / Turn 6",
                confidenceNote: "Split deliverable submission step.",
              },
            ],
            ambiguityNotes: null,
          },
        ],
        unclearRequirements: [
          {
            tempKey: "req-3",
            title: "Workspace File Uploads",
            description:
              "Both clients and freelancers upload design assets and project documents without size or format limits.",
            category: "functional",
            classification: "unclear",
            importanceFactors: { scopeImpact: 7, timeCostImpact: 5, dependencyImpact: 6, urgency: 7 },
            factorRationales: {
              scopeImpact: "Shared project uploads.",
              timeCostImpact: "Object storage & validation.",
              dependencyImpact: "Used for deliverables.",
              urgency: "High.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Founder: Inside a project workspace, both clients and freelancers need to upload files such as design assets and project documents.",
                locationHint: "Founder / Turn 3",
                confidenceNote: "Illustrative examples without upload limits.",
              },
            ],
            ambiguityNotes:
              "Accepted file formats, maximum file size limits, and workspace storage quotas are unspecified.",
          },
          {
            tempKey: "req-6",
            title: "Freelancer Task Progress Updates",
            description:
              "Freelancers update assigned task progress across standard statuses that are not enumerated.",
            category: "functional",
            classification: "unclear",
            importanceFactors: { scopeImpact: 7, timeCostImpact: 4, dependencyImpact: 6, urgency: 7 },
            factorRationales: {
              scopeImpact: "Task tracking workflow.",
              timeCostImpact: "Status transitions.",
              dependencyImpact: "Precedes review submission.",
              urgency: "High.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Founder: Freelancers must be able to update their assigned task progress across standard statuses and submit work for client review.",
                locationHint: "Founder / Turn 6",
                confidenceNote: "Split task status update behavior.",
              },
            ],
            ambiguityNotes: "Allowed status values for 'standard statuses' are unstated.",
          },
          {
            tempKey: "req-8",
            title: "Deliverable Revision Cycle Scope",
            description:
              "Clients get a fair revision cycle before final sign-off without clear bounds vs out-of-scope rework.",
            category: "functional",
            classification: "unclear",
            importanceFactors: { scopeImpact: 6, timeCostImpact: 6, dependencyImpact: 5, urgency: 5 },
            factorRationales: {
              scopeImpact: "Scope boundary management.",
              timeCostImpact: "Revision tracking.",
              dependencyImpact: "Affects final sign-off.",
              urgency: "Moderate.",
            },
            evidence: [
              {
                sourceType: BRIEF_C_FREELANCER.sourceType,
                sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                excerpt:
                  "Founder: For revisions, clients should get a fair revision cycle on deliverables before final sign-off, though what counts as a normal revision versus out-of-scope rework still feels fuzzy.",
                locationHint: "Founder / Turn 7",
                confidenceNote: "Explicitly fuzzy revision vs rework rules.",
              },
            ],
            ambiguityNotes:
              "Revision count limits and criteria distinguishing normal revisions from out-of-scope rework are undecided.",
          },
        ],
        missingDecisions: [],
        clarificationQuestions: [],
      };

      const freelancerStageB = {
        ...freelancerStageA,
        unresolvedImplementationDetails: [
          {
            requirementTempKey: "req-3",
            unresolvedDetail:
              "Accepted file formats, maximum file size limits, and workspace storage quotas are unspecified.",
            whyMaterial: "Blocks upload validation and quota enforcement.",
          },
          {
            requirementTempKey: "req-6",
            unresolvedDetail: "Allowed status values for 'standard statuses' are unstated.",
            whyMaterial: "Blocks task progress state transitions.",
          },
          {
            requirementTempKey: "req-8",
            unresolvedDetail:
              "Revision count limits and criteria distinguishing normal revisions from out-of-scope rework are undecided.",
            whyMaterial: "Blocks revision workflow limits.",
          },
        ],
      };

      // Stage C evaluates project assignment, freelancer assignment, task creation/assignment,
      // and client deliverable review/sign-off independently WITHOUT forcing a CQ on req-4 (Discussions)!
      const freelancerStageC = {
        unresolvedImplementationDetails: [],
        missingDecisions: [
          {
            tempKey: "md-1",
            title: "Workspace File Upload Limits and Quotas",
            description: "Accepted file formats, maximum file size, and workspace quotas are unstated.",
            impactSummary: "Blocks upload validation.",
            severity: "high" as const,
            relatedRequirementTempKeys: ["req-3"],
            suggestedQuestion: "Which file formats, max upload size, and storage quota apply?",
          },
          {
            tempKey: "md-2",
            title: "Post-Completion File Retention Policy",
            description: "How long uploaded files stay retained after project completion is undecided.",
            impactSummary: "Blocks archival/deletion jobs.",
            severity: "medium" as const,
            relatedRequirementTempKeys: ["req-3"],
            suggestedQuestion: "How long are uploaded files kept after a project finishes?",
          },
          {
            tempKey: "md-3",
            title: "Task Progress Status Values",
            description: "Exact values composing 'standard statuses' are unstated.",
            impactSummary: "Blocks task status machine.",
            severity: "high" as const,
            relatedRequirementTempKeys: ["req-6"],
            suggestedQuestion: "What exact task statuses are supported?",
          },
          {
            tempKey: "md-4",
            title: "Deliverable Revision Limits and Rework Definition",
            description: "Quantitative limits and criteria distinguishing normal revisions from rework are undefined.",
            impactSummary: "Blocks revision enforcement.",
            severity: "medium" as const,
            relatedRequirementTempKeys: ["req-8"],
            suggestedQuestion: "How many revision rounds are allowed and what counts as out-of-scope rework?",
          },
          {
            tempKey: "md-5",
            title: "Project Membership and Freelancer Assignment Ownership",
            description:
              "The transcript references assigned freelancers without specifying who assigns freelancers or grants workspace project access.",
            impactSummary: "Blocks project onboarding and collaborator invitation authorization.",
            severity: "high" as const,
            relatedRequirementTempKeys: ["req-1", "req-2"],
            suggestedQuestion:
              "Who is authorized to assign freelancers and invite project members to a workspace?",
          },
          {
            tempKey: "md-6",
            title: "Task Creation and Assignment Ownership",
            description:
              "Tasks are discussed without stating who creates, edits, or assigns tasks inside projects.",
            impactSummary: "Blocks role-scoped task creation and assignment permissions.",
            severity: "high" as const,
            relatedRequirementTempKeys: ["req-5", "req-6"],
            suggestedQuestion: "Who can create and assign project tasks (admins, clients, or freelancers)?",
          },
          {
            tempKey: "md-7",
            title: "Client Deliverable Review Actions and Final Sign-Off Authority",
            description:
              "Review submission and final sign-off are stated without defining client review actions (approve vs request changes) and sign-off completion rules.",
            impactSummary: "Blocks deliverable approval state transitions and closure criteria.",
            severity: "high" as const,
            relatedRequirementTempKeys: ["req-7", "req-8"],
            suggestedQuestion:
              "What actions can clients take during deliverable review, and what confirms final sign-off?",
          },
        ],
        clarificationQuestions: [
          {
            tempKey: "cq-1",
            question: "Which file formats, max upload size, and workspace storage quotas apply?",
            context: "Turn 3 gives examples without limits.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-1",
            targetRequirementTempKey: "req-3",
          },
          {
            tempKey: "cq-2",
            question: "How long should uploaded project files be kept after a project finishes?",
            context: "Turn 8 leaves retention undecided.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-2",
            targetRequirementTempKey: "req-3",
          },
          {
            tempKey: "cq-3",
            question: "Which exact status values comprise 'standard statuses' for task progress updates?",
            context: "Turn 6 leaves status enum unstated.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-3",
            targetRequirementTempKey: "req-6",
          },
          {
            tempKey: "cq-4",
            question: "How many revision rounds are fair, and what defines out-of-scope rework?",
            context: "Turn 7 states revision bounds are fuzzy.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-4",
            targetRequirementTempKey: "req-8",
          },
          {
            tempKey: "cq-5",
            question: "Who assigns freelancers and grants workspace access to projects?",
            context: "Turn 1 specifies direct collaboration with assigned freelancers without naming the assigner.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-5",
            targetRequirementTempKey: "req-1",
          },
          {
            tempKey: "cq-6",
            question: "Who creates and assigns tasks inside each project?",
            context: "Turns 5 and 6 reference tasks and assigned progress without naming task creators or assigners.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-6",
            targetRequirementTempKey: "req-5",
          },
          {
            tempKey: "cq-7",
            question: "What concrete review actions can clients take and what marks final deliverable sign-off?",
            context: "Turns 6 and 7 mention review submission and final sign-off without acceptance rules.",
            recipientRole: "Founder",
            targetMissingDecisionTempKey: "md-7",
            targetRequirementTempKey: "req-7",
          },
        ],
        analysisSummary:
          "Documented 7 missing decisions and 7 targeted clarification questions covering upload limits, retention, task statuses, revision scope, project/freelancer assignment, task ownership, and client sign-off.",
      };

      let callNum = 0;
      mockSdkGenerateContent.mockImplementation(async () => {
        callNum += 1;
        if (callNum === 1) return { text: JSON.stringify(freelancerStageA) };
        if (callNum === 2) return { text: JSON.stringify(freelancerStageB) };
        return { text: JSON.stringify(freelancerStageC) };
      });

      const result = await analyzeRequirements({
        projectId: PROJECT_ID,
        projectName: BRIEF_C_FREELANCER.projectName,
        sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
        sourceType: BRIEF_C_FREELANCER.sourceType,
        sourceText: BRIEF_C_FREELANCER.sourceText,
      });

      // Verify Turn 1 collaboration extracted cleanly as functional Confirmed (NOT ux and NOT fabricated assigner reqs).
      const collaborationReq = result.requirements.find((r) => r.tempKey === "req-1")!.requirement;
      expect(collaborationReq.category).toBe("functional");
      expect(collaborationReq.classification).toBe("confirmed");
      expect(collaborationReq.evidence[0]?.excerpt).toContain("clean project portal");
      expect(collaborationReq.evidence[0]?.locationHint).toBe("Founder / Turn 1");
      expect(
        result.requirements.every((r) => !/assign freelancer|approve deliverable/i.test(r.requirement.title)),
      ).toBe(true);

      // Independent Stage C ownership decisions have valid refs while req-4 (Discussions) is NOT padded with a forced question.
      expect(result.missingDecisions.map((d) => d.tempKey)).toEqual([
        "md-1",
        "md-2",
        "md-3",
        "md-4",
        "md-5",
        "md-6",
        "md-7",
      ]);
      expect(
        result.clarificationQuestions.some((q) => q.targetRequirementTempKey === "req-4"),
      ).toBe(false);
      expect(
        result.clarificationQuestions.every(
          (q) => q.targetMissingDecisionTempKey !== null && q.targetRequirementTempKey !== null,
        ),
      ).toBe(true);
    });

    it("preserves Confirmed Core RBAC across Admins, Faculty, and Students while isolating Admin 'campus-wide settings' separately", async () => {
      const collegeStageA = {
        analysisSummary:
          "Split Core RBAC (Confirmed) from Admin Campus-Wide Settings Management (Unclear), Student Records, Attendance Entry, Report Viewing, and Report Export.",
        confirmedRequirements: [
          {
            tempKey: "req-1",
            title: "Core Role-Based Access Control Permissions",
            description:
              "Enforce role-based permissions across Admins, Faculty (assigned course sections only), and Students (own profile and attendance only).",
            category: "functional",
            classification: "confirmed",
            importanceFactors: { scopeImpact: 9, timeCostImpact: 6, dependencyImpact: 9, urgency: 9 },
            factorRationales: {
              scopeImpact: "Core access security.",
              timeCostImpact: "Role middleware.",
              dependencyImpact: "Foundation for all features.",
              urgency: "Day-one requirement.",
            },
            evidence: [
              {
                sourceType: BRIEF_B_COLLEGE.sourceType,
                sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                excerpt:
                  "1. Role-Based Permissions: The system must enforce role-based permissions across Admins, Faculty, and Students. Admins manage campus-wide settings, faculty can access only the course sections assigned to them, and students can view only their own profile and attendance.",
                locationHint: "Item 1",
                confidenceNote: "Core Admins/Faculty/Students access boundaries.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-3",
            title: "Faculty Daily Attendance Entry",
            description:
              "Faculty members log in, open assigned classes, and mark daily attendance (present, absent, or late) for enrolled students.",
            category: "functional",
            classification: "confirmed",
            importanceFactors: { scopeImpact: 8, timeCostImpact: 5, dependencyImpact: 7, urgency: 9 },
            factorRationales: {
              scopeImpact: "Daily faculty workflow.",
              timeCostImpact: "Attendance roster UI.",
              dependencyImpact: "Feeds reports and alerts.",
              urgency: "Core operational capability.",
            },
            evidence: [
              {
                sourceType: BRIEF_B_COLLEGE.sourceType,
                sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                excerpt:
                  "3. Faculty Access & Attendance Entry: Faculty members need to log in, open their assigned classes, and mark daily attendance (present, absent, or late) for enrolled students.",
                locationHint: "Item 3",
                confidenceNote: "Explicitly enumerated statuses.",
              },
            ],
            ambiguityNotes: null,
          },
        ],
        unclearRequirements: [
          {
            tempKey: "req-2",
            title: "Admin Campus-Wide Settings Management",
            description: "Admins manage campus-wide settings whose configurable options are undefined.",
            category: "functional",
            classification: "unclear",
            importanceFactors: { scopeImpact: 6, timeCostImpact: 5, dependencyImpact: 5, urgency: 6 },
            factorRationales: {
              scopeImpact: "Admin module.",
              timeCostImpact: "Configuration screens.",
              dependencyImpact: "Independent of faculty/student course scoping.",
              urgency: "Medium.",
            },
            evidence: [
              {
                sourceType: BRIEF_B_COLLEGE.sourceType,
                sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                excerpt:
                  "1. Role-Based Permissions: The system must enforce role-based permissions across Admins, Faculty, and Students. Admins manage campus-wide settings, faculty can access only the course sections assigned to them, and students can view only their own profile and attendance.",
                locationHint: "Item 1",
                confidenceNote: "Isolated unspecified Admin campus-wide settings scope.",
              },
            ],
            ambiguityNotes: "Scope and configurable options for 'campus-wide settings' are unstated.",
          },
          {
            tempKey: "req-4",
            title: "Student Records Management",
            description:
              "Office staff and admins create, update, and search student records by ID, name, department, and enrollment status.",
            category: "functional",
            classification: "unclear",
            importanceFactors: { scopeImpact: 7, timeCostImpact: 5, dependencyImpact: 8, urgency: 8 },
            factorRationales: {
              scopeImpact: "Student roster CRUD.",
              timeCostImpact: "Forms and search.",
              dependencyImpact: "Feeds attendance.",
              urgency: "High.",
            },
            evidence: [
              {
                sourceType: BRIEF_B_COLLEGE.sourceType,
                sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                excerpt:
                  "2. Student Records: Office staff and admins must be able to create, update, and search student records including student ID, full name, department, and enrollment status.",
                locationHint: "Item 2",
                confidenceNote: "Office staff omitted from Item 1 core roles.",
              },
            ],
            ambiguityNotes: "Office staff role is referenced without being defined in core RBAC.",
          },
        ],
        missingDecisions: [],
        clarificationQuestions: [],
      };

      const collegeStageB = {
        ...collegeStageA,
        unresolvedImplementationDetails: [
          {
            requirementTempKey: "req-2",
            unresolvedDetail: "Scope and configurable options for 'campus-wide settings' are unstated.",
            whyMaterial: "Admin configuration panel cannot be designed without an explicit setting list.",
          },
          {
            requirementTempKey: "req-4",
            unresolvedDetail: "Office staff role is referenced without being defined in core RBAC.",
            whyMaterial: "Authorization rules for office staff are undefined.",
          },
        ],
      };

      const collegeStageC = {
        unresolvedImplementationDetails: [],
        missingDecisions: [
          {
            tempKey: "md-1",
            title: "Admin Campus-Wide Settings Scope",
            description: "The configurable parameters included under campus-wide settings are undefined.",
            impactSummary: "Blocks admin settings panel.",
            severity: "medium" as const,
            relatedRequirementTempKeys: ["req-2"],
            suggestedQuestion: "Which settings are managed by Admins under campus-wide settings?",
          },
          {
            tempKey: "md-2",
            title: "Office Staff Role Permissions in RBAC",
            description: "Office staff permissions beyond Admins, Faculty, and Students are undefined.",
            impactSummary: "Blocks authorization middleware for student record actions.",
            severity: "high" as const,
            relatedRequirementTempKeys: ["req-1", "req-4"],
            suggestedQuestion: "What exact role permissions apply to Office staff?",
          },
        ],
        clarificationQuestions: [
          {
            tempKey: "cq-1",
            question: "Which settings are managed by Admins under campus-wide settings?",
            context: "Item 1 does not list configurable campus-wide settings.",
            recipientRole: "Administrator",
            targetMissingDecisionTempKey: "md-1",
            targetRequirementTempKey: "req-2",
          },
          {
            tempKey: "cq-2",
            question: "What permissions should Office staff receive in the role-based access matrix?",
            context: "Item 2 grants student record access to Office staff outside Item 1's 3 roles.",
            recipientRole: "Administrator",
            targetMissingDecisionTempKey: "md-2",
            targetRequirementTempKey: "req-4",
          },
        ],
        analysisSummary:
          "Preserved Confirmed Core RBAC and Faculty Attendance Entry while isolating Admin Campus-Wide Settings and Office staff role permissions.",
      };

      let idx = 0;
      mockSdkGenerateContent.mockImplementation(async () => {
        idx += 1;
        if (idx === 1) return { text: JSON.stringify(collegeStageA) };
        if (idx === 2) return { text: JSON.stringify(collegeStageB) };
        return { text: JSON.stringify(collegeStageC) };
      });

      const result = await analyzeRequirements({
        projectId: PROJECT_ID,
        projectName: BRIEF_B_COLLEGE.projectName,
        sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
        sourceType: BRIEF_B_COLLEGE.sourceType,
        sourceText: BRIEF_B_COLLEGE.sourceText,
      });

      // Core RBAC (req-1) and Faculty Daily Attendance (req-3) remain Confirmed!
      expect(
        result.structuredOutput.confirmedRequirements.map((r) => r.tempKey),
      ).toEqual(["req-1", "req-3"]);
      // Undefined campus-wide settings (req-2) and Office staff records (req-4) are isolated as Unclear.
      expect(
        result.structuredOutput.unclearRequirements.map((r) => r.tempKey),
      ).toEqual(["req-2", "req-4"]);
      expect(result.clarificationQuestions).toHaveLength(2);
    });

    it("preserves valid structural locationHint markers and keeps null only when the source lacks reliable structure", async () => {
      const unstructuredSource =
        "Users need to export project summaries as CSV reports after closing a milestone.";

      const singleUnstructuredStageA = {
        analysisSummary: "Extracted single unstructured CSV export requirement.",
        confirmedRequirements: [
          {
            tempKey: "req-1",
            title: "Project Summary CSV Export",
            description: "Users can export project summaries as CSV reports after closing a milestone.",
            category: "functional",
            classification: "confirmed",
            importanceFactors: { scopeImpact: 5, timeCostImpact: 4, dependencyImpact: 3, urgency: 5 },
            factorRationales: {
              scopeImpact: "Single export feature.",
              timeCostImpact: "CSV serializer.",
              dependencyImpact: "Standalone report output.",
              urgency: "Standard.",
            },
            evidence: [
              {
                sourceType: "note",
                sourceLabel: "Short Note",
                excerpt: unstructuredSource,
                locationHint: null,
                confidenceNote: "Single unsegmented note without structural markers.",
              },
            ],
            ambiguityNotes: null,
          },
        ],
        unclearRequirements: [],
        missingDecisions: [],
        clarificationQuestions: [],
      };

      const singleUnstructuredStageB = {
        ...singleUnstructuredStageA,
        unresolvedImplementationDetails: [],
      };
      const singleUnstructuredStageC = {
        unresolvedImplementationDetails: [],
        missingDecisions: [],
        clarificationQuestions: [],
        analysisSummary: "No missing decisions identified.",
      };

      let step = 0;
      mockSdkGenerateContent.mockImplementation(async () => {
        step += 1;
        if (step === 1) return { text: JSON.stringify(singleUnstructuredStageA) };
        if (step === 2) return { text: JSON.stringify(singleUnstructuredStageB) };
        return { text: JSON.stringify(singleUnstructuredStageC) };
      });

      const unstructuredResult = await analyzeRequirements({
        projectId: PROJECT_ID,
        projectName: "Flat Note Project",
        sourceLabel: "Short Note",
        sourceType: "note",
        sourceText: unstructuredSource,
      });

      expect(unstructuredResult.requirements[0]?.requirement.evidence[0]?.locationHint).toBeNull();

      // Verify structured multi-paragraph email preserves Paragraph N hints cleanly across Stage A -> B -> final output.
      const structuredEmailStageA = {
        analysisSummary: "Extracted Customer Login and Browse Products with Paragraph hints.",
        confirmedRequirements: [
          {
            tempKey: "req-1",
            title: "Customer Registration and Login",
            description: "Customers register with email and password and log in to manage profiles.",
            category: "functional",
            classification: "confirmed",
            importanceFactors: { scopeImpact: 7, timeCostImpact: 4, dependencyImpact: 7, urgency: 8 },
            factorRationales: { scopeImpact: "Auth.", timeCostImpact: "Std.", dependencyImpact: "Core.", urgency: "MVP." },
            evidence: [
              {
                sourceType: BRIEF_A_ECOMMERCE.sourceType,
                sourceLabel: BRIEF_A_ECOMMERCE.sourceLabel,
                excerpt:
                  "Customers must be able to register an account using an email address and password and log in to manage their profile.",
                locationHint: "Paragraph 1",
                confidenceNote: "First body requirement paragraph.",
              },
            ],
            ambiguityNotes: null,
          },
          {
            tempKey: "req-2",
            title: "Browse Products by Category",
            description: "Shoppers browse products by category.",
            category: "functional",
            classification: "confirmed",
            importanceFactors: { scopeImpact: 6, timeCostImpact: 4, dependencyImpact: 5, urgency: 7 },
            factorRationales: { scopeImpact: "Catalog.", timeCostImpact: "Filter.", dependencyImpact: "Products.", urgency: "MVP." },
            evidence: [
              {
                sourceType: BRIEF_A_ECOMMERCE.sourceType,
                sourceLabel: BRIEF_A_ECOMMERCE.sourceLabel,
                excerpt:
                  "On the storefront, shoppers need to browse products by category and search the catalog by product name or keyword.",
                locationHint: "Paragraph 2",
                confidenceNote: "Second body requirement paragraph.",
              },
            ],
            ambiguityNotes: null,
          },
        ],
        unclearRequirements: [],
        missingDecisions: [],
        clarificationQuestions: [],
      };

      step = 0;
      mockSdkGenerateContent.mockImplementation(async () => {
        step += 1;
        if (step === 1) return { text: JSON.stringify(structuredEmailStageA) };
        if (step === 2) {
          return {
            text: JSON.stringify({
              ...structuredEmailStageA,
              unresolvedImplementationDetails: [],
            }),
          };
        }
        return { text: JSON.stringify(singleUnstructuredStageC) };
      });

      const structuredResult = await analyzeRequirements({
        projectId: PROJECT_ID,
        projectName: BRIEF_A_ECOMMERCE.projectName,
        sourceLabel: BRIEF_A_ECOMMERCE.sourceLabel,
        sourceType: BRIEF_A_ECOMMERCE.sourceType,
        sourceText: BRIEF_A_ECOMMERCE.sourceText,
      });

      expect(
        structuredResult.requirements.map((r) => r.requirement.evidence[0]?.locationHint),
      ).toEqual(["Paragraph 1", "Paragraph 2"]);
    });

    it("collapses Milestone 6D.2 paraphrased ambiguity restatements in mergeAmbiguityNotes() while preserving genuinely distinct unresolved concepts", () => {
      const normalized = validateAndNormalizeStageBClassification(
        aiClassificationStageOutputSchema.parse({
          analysisSummary: "Audited 6D.2 paraphrase patterns alongside genuinely distinct concepts.",
          unresolvedImplementationDetails: [
            {
              requirementTempKey: "req-1",
              unresolvedDetail: "Online payment provider has not been chosen.",
              whyMaterial: "Blocks gateway SDK integration.",
            },
            {
              requirementTempKey: "req-2",
              unresolvedDetail:
                "Current order statuses are referenced without enumerating the allowed status values.",
              whyMaterial: "Blocks order state machine.",
            },
            {
              requirementTempKey: "req-3",
              unresolvedDetail:
                "The scope and concrete configuration items encompassed by 'campus-wide settings' are undefined.",
              whyMaterial: "Blocks admin configuration UI.",
            },
            {
              requirementTempKey: "req-4",
              unresolvedDetail:
                "'Office staff' are granted student record creation and update permissions, but office staff are not defined among the core system roles (Admins, Faculty, Students).",
              whyMaterial: "Blocks RBAC role mapping.",
            },
            {
              requirementTempKey: "req-5",
              unresolvedDetail:
                "The attendance dropping threshold percentage and communication channel/mechanism are undecided.",
              whyMaterial: "Blocks alert triggers.",
            },
            {
              requirementTempKey: "req-6",
              unresolvedDetail:
                "The report viewing capability lacks specific layout, metric definition, or pagination rules.",
              whyMaterial: "Blocks reporting UI.",
            },
            {
              requirementTempKey: "req-7",
              unresolvedDetail: "Department coordinator role permissions are undefined.",
              whyMaterial: "Blocks coordinator access scoping.",
            },
            {
              requirementTempKey: "req-8",
              unresolvedDetail: "Maximum upload file size is unspecified.",
              whyMaterial: "Blocks upload size validation.",
            },
            {
              requirementTempKey: "req-8",
              unresolvedDetail: "Workspace storage quota is unspecified.",
              whyMaterial: "Blocks quota enforcement.",
            },
            {
              requirementTempKey: "req-9",
              unresolvedDetail: "Allowed order status values are unspecified.",
              whyMaterial: "Blocks status badges.",
            },
          ],
          confirmedRequirements: [],
          unclearRequirements: [
            {
              tempKey: "req-1",
              title: "Online Payment During Checkout",
              description: "Process online payment before order confirmation.",
              category: "functional",
              classification: "unclear",
              importanceFactors: { scopeImpact: 9, timeCostImpact: 7, dependencyImpact: 9, urgency: 9 },
              evidence: [
                {
                  sourceType: BRIEF_A_ECOMMERCE.sourceType,
                  sourceLabel: BRIEF_A_ECOMMERCE.sourceLabel,
                  excerpt:
                    "Customers must complete online payment during checkout before an order is confirmed, although we have not chosen an online payment provider yet.",
                  locationHint: "Paragraph 4",
                  confidenceNote: "Payment deferral.",
                },
              ],
              ambiguityNotes:
                "Payment provider is explicitly unchosen, preventing concrete API integration and testing.",
            },
            {
              tempKey: "req-2",
              title: "Order History and Status Tracking",
              description: "Show past orders and current order statuses.",
              category: "functional",
              classification: "unclear",
              importanceFactors: { scopeImpact: 6, timeCostImpact: 4, dependencyImpact: 5, urgency: 6 },
              evidence: [
                {
                  sourceType: BRIEF_A_ECOMMERCE.sourceType,
                  sourceLabel: BRIEF_A_ECOMMERCE.sourceLabel,
                  excerpt:
                    "Logged-in customers need an order history page showing their past orders and current order statuses.",
                  locationHint: "Paragraph 5",
                  confidenceNote: "Status list omitted.",
                },
              ],
              ambiguityNotes:
                "Allowed order status values and state transitions are not enumerated in the source.",
            },
            {
              tempKey: "req-3",
              title: "Admin Campus-Wide Settings",
              description: "Admins manage campus-wide settings.",
              category: "functional",
              classification: "unclear",
              importanceFactors: { scopeImpact: 6, timeCostImpact: 5, dependencyImpact: 5, urgency: 6 },
              evidence: [
                {
                  sourceType: BRIEF_B_COLLEGE.sourceType,
                  sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                  excerpt:
                    "1. Role-Based Permissions: The system must enforce role-based permissions across Admins, Faculty, and Students. Admins manage campus-wide settings, faculty can access only the course sections assigned to them, and students can view only their own profile and attendance.",
                  locationHint: "Item 1",
                  confidenceNote: "Undefined settings scope.",
                },
              ],
              ambiguityNotes:
                "The specific scope and configuration options for 'campus-wide settings' are unstated.",
            },
            {
              tempKey: "req-4",
              title: "Student Records Management",
              description: "Office staff and admins manage student records.",
              category: "functional",
              classification: "unclear",
              importanceFactors: { scopeImpact: 7, timeCostImpact: 5, dependencyImpact: 8, urgency: 8 },
              evidence: [
                {
                  sourceType: BRIEF_B_COLLEGE.sourceType,
                  sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                  excerpt:
                    "2. Student Records: Office staff and admins must be able to create, update, and search student records including student ID, full name, department, and enrollment status.",
                  locationHint: "Item 2",
                  confidenceNote: "Unmapped Office staff role.",
                },
              ],
              ambiguityNotes:
                "Office staff role is referenced here but is omitted from the core RBAC role list.",
            },
            {
              tempKey: "req-5",
              title: "Attendance Alerts for At-Risk Students",
              description: "Notify students below expected standing.",
              category: "functional",
              classification: "unclear",
              importanceFactors: { scopeImpact: 7, timeCostImpact: 5, dependencyImpact: 6, urgency: 7 },
              evidence: [
                {
                  sourceType: BRIEF_B_COLLEGE.sourceType,
                  sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                  excerpt:
                    "6. Attendance Alerts: Students whose attendance drops below expected standing need to be notified early, but we have not decided the notification mechanism or channel yet.",
                  locationHint: "Item 6",
                  confidenceNote: "Alert threshold and channel undecided.",
                },
              ],
              ambiguityNotes:
                "The specific threshold percentage and notification channel/mechanism are undecided.",
            },
            {
              tempKey: "req-6",
              title: "Attendance Report Viewing",
              description: "View attendance percentage reports.",
              category: "functional",
              classification: "unclear",
              importanceFactors: { scopeImpact: 6, timeCostImpact: 5, dependencyImpact: 5, urgency: 6 },
              evidence: [
                {
                  sourceType: BRIEF_B_COLLEGE.sourceType,
                  sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                  excerpt:
                    "4. Attendance Reports: Faculty and department coordinators must be able to view and export attendance percentage reports filtered by course section, date range, or student.",
                  locationHint: "Item 4",
                  confidenceNote: "Coordinator scope vs layout/pagination.",
                },
              ],
              ambiguityNotes:
                "Report layout, calculation specifics, and department coordinator permissions are unspecified.",
            },
            {
              tempKey: "req-7",
              title: "Cross-Role Data Access",
              description: "Two distinct unmapped roles require clarification.",
              category: "functional",
              classification: "unclear",
              importanceFactors: { scopeImpact: 6, timeCostImpact: 5, dependencyImpact: 6, urgency: 6 },
              evidence: [
                {
                  sourceType: BRIEF_B_COLLEGE.sourceType,
                  sourceLabel: BRIEF_B_COLLEGE.sourceLabel,
                  excerpt:
                    "2. Student Records: Office staff and admins must be able to create, update, and search student records including student ID, full name, department, and enrollment status.",
                  locationHint: "Item 2",
                  confidenceNote: "Distinct unmapped role subjects.",
                },
              ],
              ambiguityNotes: "Office staff role permissions are undefined.",
            },
            {
              tempKey: "req-8",
              title: "Workspace File Uploads",
              description: "Upload files inside project workspace.",
              category: "functional",
              classification: "unclear",
              importanceFactors: { scopeImpact: 7, timeCostImpact: 6, dependencyImpact: 6, urgency: 7 },
              evidence: [
                {
                  sourceType: BRIEF_C_FREELANCER.sourceType,
                  sourceLabel: BRIEF_C_FREELANCER.sourceLabel,
                  excerpt:
                    "Inside a project workspace, both clients and freelancers need to upload files such as design assets and project documents.",
                  locationHint: "Founder / Turn 3",
                  confidenceNote: "Multiple distinct upload limits.",
                },
              ],
              ambiguityNotes: "Accepted file formats are unspecified.",
            },
            {
              tempKey: "req-9",
              title: "Checkout Order Processing",
              description: "Pay online and track current order statuses.",
              category: "functional",
              classification: "unclear",
              importanceFactors: { scopeImpact: 8, timeCostImpact: 6, dependencyImpact: 8, urgency: 9 },
              evidence: [
                {
                  sourceType: BRIEF_A_ECOMMERCE.sourceType,
                  sourceLabel: BRIEF_A_ECOMMERCE.sourceLabel,
                  excerpt:
                    "Customers must complete online payment during checkout before an order is confirmed, although we have not chosen an online payment provider yet.",
                  locationHint: "Paragraph 4",
                  confidenceNote: "Distinct payment and status gaps.",
                },
              ],
              ambiguityNotes: "Online payment provider has not been chosen.",
            },
          ],
          missingDecisions: [],
          clarificationQuestions: [],
        }),
      );

      const notesByKey = new Map(
        normalized.unclearRequirements.map((r) => [r.tempKey, r.ambiguityNotes ?? ""]),
      );

      // All 5 pure 6D.2 paraphrase pairs collapse into a single concise sentence!
      expect(notesByKey.get("req-1")).toBe("Online payment provider has not been chosen.");
      expect(notesByKey.get("req-2")!.match(/[.?!]/g)).toHaveLength(1);
      expect(notesByKey.get("req-3")!.match(/[.?!]/g)).toHaveLength(1);
      expect(notesByKey.get("req-4")!.match(/[.?!]/g)).toHaveLength(1);
      expect(notesByKey.get("req-5")!.match(/[.?!]/g)).toHaveLength(1);

      // Genuinely distinct concepts remain preserved across all counterexample patterns!
      expect(notesByKey.get("req-6")).toContain("department coordinator permissions");
      expect(notesByKey.get("req-6")).toContain("pagination rules");
      expect(notesByKey.get("req-7")).toContain("Office staff role permissions");
      expect(notesByKey.get("req-7")).toContain("Department coordinator role permissions");
      expect(notesByKey.get("req-8")).toContain("Accepted file formats are unspecified.");
      expect(notesByKey.get("req-8")).toContain("Maximum upload file size is unspecified.");
      expect(notesByKey.get("req-8")).toContain("Workspace storage quota is unspecified.");
      expect(notesByKey.get("req-9")).toContain("Online payment provider has not been chosen.");
      expect(notesByKey.get("req-9")).toContain("Allowed order status values are unspecified.");
    });
  });
});
