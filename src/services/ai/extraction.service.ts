import "server-only";

import {
  aiAnalysisStructuredOutputSchema,
  validateAndGroundAiAnalysis,
} from "@/lib/validation";
import {
  buildRequirementExtractionPrompt,
  EXTRACTION_PROMPT_VERSION,
  EXTRACTION_SYSTEM_INSTRUCTION,
} from "@/prompts";
import {
  MISSING_INFO_SEVERITIES,
  REQUIREMENT_CATEGORIES,
  SOURCE_TYPES,
  type AiAnalysisStructuredOutput,
  type GroundedAnalysisResult,
} from "@/types";
import type {
  ExtractionInput,
  RequirementExtractionService,
} from "../types";
import { generateGeminiStructuredOutput } from "./gemini-json";

const EVIDENCE_JSON_SCHEMA = {
  type: "object",
  properties: {
    sourceType: { type: "string", enum: [...SOURCE_TYPES] },
    sourceLabel: { type: "string" },
    excerpt: { type: "string" },
    locationHint: { anyOf: [{ type: "string" }, { type: "null" }] },
    confidenceNote: { anyOf: [{ type: "string" }, { type: "null" }] },
  },
  required: [
    "sourceType",
    "sourceLabel",
    "excerpt",
    "locationHint",
    "confidenceNote",
  ],
  additionalProperties: false,
};

const IMPORTANCE_FACTORS_JSON_SCHEMA = {
  type: "object",
  properties: {
    scopeImpact: { type: "number", minimum: 0, maximum: 10 },
    timeCostImpact: { type: "number", minimum: 0, maximum: 10 },
    dependencyImpact: { type: "number", minimum: 0, maximum: 10 },
    urgency: { type: "number", minimum: 0, maximum: 10 },
  },
  required: ["scopeImpact", "timeCostImpact", "dependencyImpact", "urgency"],
  additionalProperties: false,
};

function buildRequirementItemJsonSchema(
  classification: "confirmed" | "unclear",
) {
  return {
    type: "object",
    properties: {
      tempKey: { type: "string" },
      title: { type: "string" },
      description: { type: "string" },
      category: { type: "string", enum: [...REQUIREMENT_CATEGORIES] },
      classification: { type: "string", enum: [classification] },
      importanceFactors: IMPORTANCE_FACTORS_JSON_SCHEMA,
      evidence: {
        type: "array",
        items: EVIDENCE_JSON_SCHEMA,
        ...(classification === "confirmed" ? { minItems: 1 } : {}),
      },
      ambiguityNotes: { anyOf: [{ type: "string" }, { type: "null" }] },
    },
    required: [
      "tempKey",
      "title",
      "description",
      "category",
      "classification",
      "importanceFactors",
      "evidence",
      "ambiguityNotes",
    ],
    additionalProperties: false,
  };
}

export const EXTRACTION_RESPONSE_JSON_SCHEMA = {
  type: "object",
  properties: {
    analysisSummary: { type: "string" },
    confirmedRequirements: {
      type: "array",
      items: buildRequirementItemJsonSchema("confirmed"),
    },
    unclearRequirements: {
      type: "array",
      items: buildRequirementItemJsonSchema("unclear"),
    },
    missingDecisions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          tempKey: { type: "string" },
          title: { type: "string" },
          description: { type: "string" },
          impactSummary: { type: "string" },
          severity: { type: "string", enum: [...MISSING_INFO_SEVERITIES] },
          relatedRequirementTempKeys: {
            type: "array",
            items: { type: "string" },
          },
          suggestedQuestion: { type: "string" },
        },
        required: [
          "tempKey",
          "title",
          "description",
          "impactSummary",
          "severity",
          "relatedRequirementTempKeys",
          "suggestedQuestion",
        ],
        additionalProperties: false,
      },
    },
    clarificationQuestions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          tempKey: { type: "string" },
          question: { type: "string" },
          context: { type: "string" },
          recipientRole: { anyOf: [{ type: "string" }, { type: "null" }] },
          targetMissingDecisionTempKey: {
            anyOf: [{ type: "string" }, { type: "null" }],
          },
          targetRequirementTempKey: {
            anyOf: [{ type: "string" }, { type: "null" }],
          },
        },
        required: [
          "tempKey",
          "question",
          "context",
          "recipientRole",
          "targetMissingDecisionTempKey",
          "targetRequirementTempKey",
        ],
        additionalProperties: false,
      },
    },
  },
  required: [
    "analysisSummary",
    "confirmedRequirements",
    "unclearRequirements",
    "missingDecisions",
    "clarificationQuestions",
  ],
  additionalProperties: false,
};

export class GeminiExtractionService implements RequirementExtractionService {
  async extractGrounded(
    input: ExtractionInput,
  ): Promise<GroundedAnalysisResult> {
    const prompt = buildRequirementExtractionPrompt({
      projectName: input.projectName,
      sourceLabel: input.sourceLabel,
      sourceType: input.sourceType,
      sourceText: input.sourceText,
    });

    const { data, model } = await generateGeminiStructuredOutput({
      stage: "requirement_extraction",
      systemInstruction: EXTRACTION_SYSTEM_INSTRUCTION,
      prompt,
      responseJsonSchema: EXTRACTION_RESPONSE_JSON_SCHEMA,
      zodSchema: aiAnalysisStructuredOutputSchema,
    });

    const grounded = validateAndGroundAiAnalysis(data, input.sourceText);
    return {
      ...grounded,
      analysis: {
        ...grounded.analysis,
        modelMetadata: {
          model,
          promptVersion: EXTRACTION_PROMPT_VERSION,
        },
      },
    };
  }

  async extract(input: ExtractionInput): Promise<AiAnalysisStructuredOutput> {
    const result = await this.extractGrounded(input);
    return result.analysis;
  }
}

export const requirementExtractionService: RequirementExtractionService =
  new GeminiExtractionService();
