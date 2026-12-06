import "server-only";

import { z } from "zod";
import { aiMissingDecisionSchema } from "@/lib/validation";
import {
  buildMissingInfoPrompt,
  MISSING_INFO_SYSTEM_INSTRUCTION,
} from "@/prompts";
import { MISSING_INFO_SEVERITIES, type AiMissingDecision } from "@/types";
import type { MissingInfoAnalysisService } from "../types";
import { generateGeminiStructuredOutput } from "./gemini-json";

const missingInfoResponseZodSchema = z.object({
  missingDecisions: z.array(aiMissingDecisionSchema),
});

const MISSING_INFO_RESPONSE_JSON_SCHEMA = {
  type: "object",
  properties: {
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
  },
  required: ["missingDecisions"],
  additionalProperties: false,
};

export class GeminiMissingInfoService implements MissingInfoAnalysisService {
  async analyzeGaps(
    projectName: string,
    sourceText: string,
    extractedTitles: string[],
  ): Promise<AiMissingDecision[]> {
    const prompt = buildMissingInfoPrompt({
      projectName,
      sourceText,
      extractedRequirementTitles: extractedTitles,
    });

    const { data } = await generateGeminiStructuredOutput({
      stage: "missing_info_analysis",
      systemInstruction: MISSING_INFO_SYSTEM_INSTRUCTION,
      prompt,
      responseJsonSchema: MISSING_INFO_RESPONSE_JSON_SCHEMA,
      zodSchema: missingInfoResponseZodSchema,
    });

    return data.missingDecisions;
  }
}

export const missingInfoAnalysisService: MissingInfoAnalysisService =
  new GeminiMissingInfoService();
