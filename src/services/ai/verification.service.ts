import "server-only";

import {
  aiVerificationReportSchema,
  isExcerptGroundedInSource,
  normalizeTextForGrounding,
} from "@/lib/validation";
import {
  buildVerificationPrompt,
  VERIFICATION_PROMPT_VERSION,
  VERIFICATION_SYSTEM_INSTRUCTION,
} from "@/prompts";
import {
  REQUIREMENT_CATEGORIES,
  REQUIREMENT_CLASSIFICATIONS,
  type AiAnalysisStructuredOutput,
  type AiVerificationImportanceFlag,
  type AiVerificationIssue,
  type AiVerificationMissedRequirement,
  type AiVerificationReport,
} from "@/types";
import type {
  AnalysisVerificationService,
  VerificationInput,
} from "../types";
import { generateGeminiStructuredOutput } from "./gemini-json";

const VERIFICATION_ISSUE_JSON_SCHEMA = {
  type: "object",
  properties: {
    relatedRequirementTempKey: {
      anyOf: [{ type: "string" }, { type: "null" }],
    },
    severity: { type: "string", enum: ["low", "medium", "high"] },
    summary: { type: "string" },
    detail: { type: "string" },
  },
  required: ["relatedRequirementTempKey", "severity", "summary", "detail"],
  additionalProperties: false,
};

const VERIFICATION_RESPONSE_JSON_SCHEMA = {
  type: "object",
  properties: {
    verificationSummary: { type: "string" },
    missedRequirements: {
      type: "array",
      items: {
        type: "object",
        properties: {
          title: { type: "string" },
          description: { type: "string" },
          category: { type: "string", enum: [...REQUIREMENT_CATEGORIES] },
          suggestedClassification: {
            type: "string",
            enum: [...REQUIREMENT_CLASSIFICATIONS],
          },
          evidenceExcerpt: { type: "string" },
          reason: { type: "string" },
        },
        required: [
          "title",
          "description",
          "category",
          "suggestedClassification",
          "evidenceExcerpt",
          "reason",
        ],
        additionalProperties: false,
      },
    },
    contradictions: { type: "array", items: VERIFICATION_ISSUE_JSON_SCHEMA },
    unsupportedAssumptions: {
      type: "array",
      items: VERIFICATION_ISSUE_JSON_SCHEMA,
    },
    incorrectInterpretations: {
      type: "array",
      items: VERIFICATION_ISSUE_JSON_SCHEMA,
    },
    missingEvidence: { type: "array", items: VERIFICATION_ISSUE_JSON_SCHEMA },
    importanceClassificationFlags: {
      type: "array",
      items: {
        type: "object",
        properties: {
          requirementTempKey: { type: "string" },
          issue: { type: "string" },
          suggestedClassification: {
            type: "string",
            enum: [...REQUIREMENT_CLASSIFICATIONS],
          },
          suggestedAdjustmentNote: { type: "string" },
        },
        required: [
          "requirementTempKey",
          "issue",
          "suggestedAdjustmentNote",
        ],
        additionalProperties: false,
      },
    },
  },
  required: [
    "verificationSummary",
    "missedRequirements",
    "contradictions",
    "unsupportedAssumptions",
    "incorrectInterpretations",
    "missingEvidence",
    "importanceClassificationFlags",
  ],
  additionalProperties: false,
};

function isDuplicateOfPass1(
  candidate: AiVerificationMissedRequirement,
  pass1: AiAnalysisStructuredOutput,
): boolean {
  const normalizedTitle = normalizeTextForGrounding(candidate.title);
  const allPass1 = [
    ...pass1.confirmedRequirements,
    ...pass1.unclearRequirements,
  ];
  return allPass1.some((existing) => {
    const existingTitle = normalizeTextForGrounding(existing.title);
    return (
      existingTitle === normalizedTitle ||
      existingTitle.includes(normalizedTitle) ||
      normalizedTitle.includes(existingTitle)
    );
  });
}

function collectDeterministicVerificationFindings(
  input: VerificationInput,
): {
  missingEvidence: AiVerificationIssue[];
  importanceFlags: AiVerificationImportanceFlag[];
} {
  const missingEvidence: AiVerificationIssue[] = [];
  const importanceFlags: AiVerificationImportanceFlag[] = [];
  const allReqs = [
    ...input.pass1Analysis.confirmedRequirements,
    ...input.pass1Analysis.unclearRequirements,
  ];

  const downgradedSet = new Set(input.downgradedRequirementTempKeys ?? []);

  for (const req of allReqs) {
    if (req.evidence.length === 0) {
      missingEvidence.push({
        relatedRequirementTempKey: req.tempKey,
        severity: "medium",
        summary: `No source evidence attached to "${req.title}"`,
        detail:
          "Unclear requirement has zero source excerpts; attach verbatim evidence or clarify with client.",
      });
    } else {
      for (const ev of req.evidence) {
        if (!isExcerptGroundedInSource(ev.excerpt, input.sourceText)) {
          missingEvidence.push({
            relatedRequirementTempKey: req.tempKey,
            severity: "high",
            summary: `Ungrounded evidence excerpt on "${req.title}"`,
            detail:
              "Cited evidence excerpt could not be matched verbatim against the submitted source text.",
          });
        }
      }
    }

    if (downgradedSet.has(req.tempKey)) {
      importanceFlags.push({
        requirementTempKey: req.tempKey,
        issue: "Pass 1 classified item as confirmed without verbatim evidence.",
        suggestedClassification: "unclear",
        suggestedAdjustmentNote:
          "Automatically kept as unclear pending developer verification of source evidence.",
      });
    }
  }

  return { missingEvidence, importanceFlags };
}

export class GeminiVerificationService implements AnalysisVerificationService {
  async verify(input: VerificationInput): Promise<AiVerificationReport> {
    const prompt = buildVerificationPrompt({
      projectName: input.projectName,
      sourceText: input.sourceText,
      pass1Analysis: input.pass1Analysis,
    });

    const { data, model } = await generateGeminiStructuredOutput({
      stage: "independent_verification",
      systemInstruction: VERIFICATION_SYSTEM_INSTRUCTION,
      prompt,
      responseJsonSchema: VERIFICATION_RESPONSE_JSON_SCHEMA,
      zodSchema: aiVerificationReportSchema,
    });

    const deterministic = collectDeterministicVerificationFindings(input);

    const uniqueMissed = data.missedRequirements.filter(
      (missed) =>
        !isDuplicateOfPass1(missed, input.pass1Analysis) &&
        isExcerptGroundedInSource(missed.evidenceExcerpt, input.sourceText),
    );

    return {
      verificationSummary: data.verificationSummary,
      missedRequirements: uniqueMissed,
      contradictions: data.contradictions,
      unsupportedAssumptions: data.unsupportedAssumptions,
      incorrectInterpretations: data.incorrectInterpretations,
      missingEvidence: [...deterministic.missingEvidence, ...data.missingEvidence],
      importanceClassificationFlags: [
        ...deterministic.importanceFlags,
        ...data.importanceClassificationFlags,
      ],
      modelMetadata: {
        model,
        promptVersion: VERIFICATION_PROMPT_VERSION,
      },
    };
  }
}

export const analysisVerificationService: AnalysisVerificationService =
  new GeminiVerificationService();
