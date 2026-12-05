import "server-only";

import { createGeminiClient } from "@/lib/gemini/client";
import { buildRequirementExtractionPrompt } from "@/prompts";
import type { AiAnalysisStructuredOutput } from "@/types";
import {
  NotImplementedServiceError,
  type ExtractionInput,
  type RequirementExtractionService,
} from "../types";

export class GeminiExtractionService implements RequirementExtractionService {
  async extract(input: ExtractionInput): Promise<AiAnalysisStructuredOutput> {
    const _client = createGeminiClient();
    const _prompt = buildRequirementExtractionPrompt({
      projectName: input.projectName,
      sourceLabel: input.sourceLabel,
      sourceType: input.sourceType,
      sourceText: input.sourceText,
    });
    void _client;
    void _prompt;

    throw new NotImplementedServiceError(
      "Gemini requirement extraction",
      "ai-extraction",
      "Call Gemini structured generation, parse with aiAnalysisStructuredOutputSchema, and compute importance scores in application logic.",
    );
  }
}

export const requirementExtractionService: RequirementExtractionService =
  new GeminiExtractionService();
