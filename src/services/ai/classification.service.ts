import "server-only";

import { z } from "zod";
import {
  aiConfirmedRequirementSchema,
  aiUnclearRequirementSchema,
} from "@/lib/validation";
import {
  buildClassificationPrompt,
  CLASSIFICATION_SYSTEM_INSTRUCTION,
} from "@/prompts";
import {
  REQUIREMENT_CATEGORIES,
  REQUIREMENT_CLASSIFICATIONS,
  SOURCE_TYPES,
  type AiExtractedRequirement,
} from "@/types";
import type { RequirementClassificationService } from "../types";
import { generateGeminiStructuredOutput } from "./gemini-json";

const classificationResponseZodSchema = z.object({
  requirements: z.array(
    z.union([aiConfirmedRequirementSchema, aiUnclearRequirementSchema]),
  ),
});

const CLASSIFICATION_RESPONSE_JSON_SCHEMA = {
  type: "object",
  properties: {
    requirements: {
      type: "array",
      items: {
        type: "object",
        properties: {
          tempKey: { type: "string" },
          title: { type: "string" },
          description: { type: "string" },
          category: { type: "string", enum: [...REQUIREMENT_CATEGORIES] },
          classification: {
            type: "string",
            enum: [...REQUIREMENT_CLASSIFICATIONS],
          },
          importanceFactors: {
            type: "object",
            properties: {
              scopeImpact: { type: "number", minimum: 0, maximum: 10 },
              timeCostImpact: { type: "number", minimum: 0, maximum: 10 },
              dependencyImpact: { type: "number", minimum: 0, maximum: 10 },
              urgency: { type: "number", minimum: 0, maximum: 10 },
            },
            required: [
              "scopeImpact",
              "timeCostImpact",
              "dependencyImpact",
              "urgency",
            ],
            additionalProperties: false,
          },
          evidence: {
            type: "array",
            items: {
              type: "object",
              properties: {
                sourceType: { type: "string", enum: [...SOURCE_TYPES] },
                sourceLabel: { type: "string" },
                excerpt: { type: "string" },
                locationHint: { anyOf: [{ type: "string" }, { type: "null" }] },
                confidenceNote: {
                  anyOf: [{ type: "string" }, { type: "null" }],
                },
              },
              required: [
                "sourceType",
                "sourceLabel",
                "excerpt",
                "locationHint",
                "confidenceNote",
              ],
              additionalProperties: false,
            },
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
      },
    },
  },
  required: ["requirements"],
  additionalProperties: false,
};

export class GeminiClassificationService
  implements RequirementClassificationService
{
  async classifyAndScoreFactors(
    projectName: string,
    candidates: AiExtractedRequirement[],
  ): Promise<AiExtractedRequirement[]> {
    if (candidates.length === 0) {
      return [];
    }

    const prompt = buildClassificationPrompt({
      projectName,
      candidateCount: candidates.length,
      serializedCandidates: JSON.stringify(candidates),
    });

    const { data } = await generateGeminiStructuredOutput({
      stage: "requirement_classification",
      systemInstruction: CLASSIFICATION_SYSTEM_INSTRUCTION,
      prompt,
      responseJsonSchema: CLASSIFICATION_RESPONSE_JSON_SCHEMA,
      zodSchema: classificationResponseZodSchema,
    });

    return data.requirements;
  }
}

export const requirementClassificationService: RequirementClassificationService =
  new GeminiClassificationService();
