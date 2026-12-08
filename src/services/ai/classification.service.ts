import "server-only";

import {
  AI_CLASSIFICATION_STAGE_JSON_SCHEMA,
  aiClassificationStageOutputSchema,
  sanitizeCandidatesForClassification,
  validateAndNormalizeStageBClassification,
  type AnalysisSourceInput,
} from "@/lib/ai/analyze-requirements";
import { generateStructuredOutput } from "@/lib/gemini/structured-output";
import { buildClassificationPromptParts } from "@/prompts";
import type { AiExtractedRequirement } from "@/types";
import type { RequirementClassificationService } from "../types";

export interface ClassifyRequirementsStageOptions {
  projectSummary?: string | null;
  sources?: AnalysisSourceInput[];
  generateStructured?: typeof generateStructuredOutput;
  model?: string;
  signal?: AbortSignal;
}

export class GeminiClassificationService
  implements RequirementClassificationService
{
  async classifyAndScoreFactors(
    projectName: string,
    candidates: AiExtractedRequirement[],
    options: ClassifyRequirementsStageOptions = {},
  ): Promise<AiExtractedRequirement[]> {
    const runStructured = options.generateStructured ?? generateStructuredOutput;
    const sanitizedCandidates = sanitizeCandidatesForClassification(candidates);
    const prompt = buildClassificationPromptParts({
      projectName,
      projectSummary: options.projectSummary ?? null,
      candidateCount: sanitizedCandidates.length,
      serializedCandidates: JSON.stringify(sanitizedCandidates),
      ...(options.sources ? { sources: options.sources } : {}),
    });

    const rawOutput = await runStructured({
      systemInstruction: prompt.systemInstruction,
      userPrompt: prompt.userPrompt,
      responseJsonSchema: AI_CLASSIFICATION_STAGE_JSON_SCHEMA,
      schema: aiClassificationStageOutputSchema,
      ...(options.model ? { model: options.model } : {}),
      ...(options.signal ? { abortSignal: options.signal } : {}),
    });

    const parsed = aiClassificationStageOutputSchema.parse(rawOutput);
    const normalized = validateAndNormalizeStageBClassification(parsed);

    return [
      ...normalized.confirmedRequirements,
      ...normalized.unclearRequirements,
    ];
  }
}

export const requirementClassificationService: RequirementClassificationService =
  new GeminiClassificationService();
