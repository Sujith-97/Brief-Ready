import "server-only";

import {
  AI_MISSING_INFO_STAGE_JSON_SCHEMA,
  aiMissingInfoStageOutputSchema,
  deduplicateMissingDecisions,
  type AnalysisSourceInput,
} from "@/lib/ai/analyze-requirements";
import { GeminiGroundingError } from "@/lib/gemini/errors";
import { validateMissingDecisionsIntegrity } from "@/lib/gemini/grounding";
import { generateStructuredOutput } from "@/lib/gemini/structured-output";
import { buildMissingInfoPromptParts } from "@/prompts";
import type { AiMissingDecision } from "@/types";
import type { MissingInfoAnalysisService } from "../types";

export interface AnalyzeMissingInfoStageOptions {
  projectSummary?: string | null;
  sources?: AnalysisSourceInput[];
  generateStructured?: typeof generateStructuredOutput;
  model?: string;
  signal?: AbortSignal;
}

export class GeminiMissingInfoService implements MissingInfoAnalysisService {
  async analyzeGaps(
    projectName: string,
    sourceText: string,
    extractedTitles: string[],
    options: AnalyzeMissingInfoStageOptions = {},
  ): Promise<AiMissingDecision[]> {
    const runStructured = options.generateStructured ?? generateStructuredOutput;
    const prompt = buildMissingInfoPromptParts({
      projectName,
      projectSummary: options.projectSummary ?? null,
      sourceText,
      extractedRequirementTitles: extractedTitles,
      ...(options.sources ? { sources: options.sources } : {}),
    });

    const rawOutput = await runStructured({
      systemInstruction: prompt.systemInstruction,
      userPrompt: prompt.userPrompt,
      responseJsonSchema: AI_MISSING_INFO_STAGE_JSON_SCHEMA,
      schema: aiMissingInfoStageOutputSchema,
      ...(options.model ? { model: options.model } : {}),
      ...(options.signal ? { abortSignal: options.signal } : {}),
    });

    if (
      rawOutput &&
      typeof rawOutput === "object" &&
      "missingDecisions" in rawOutput &&
      Array.isArray(rawOutput.missingDecisions)
    ) {
      const issues = validateMissingDecisionsIntegrity(rawOutput.missingDecisions);
      if (issues.length > 0) {
        throw new GeminiGroundingError(issues);
      }
    }

    const parsed = aiMissingInfoStageOutputSchema.parse(rawOutput);
    const deduplicated = deduplicateMissingDecisions(
      parsed.missingDecisions,
      parsed.clarificationQuestions,
    );

    return deduplicated.missingDecisions;
  }
}

export const missingInfoAnalysisService: MissingInfoAnalysisService =
  new GeminiMissingInfoService();
