import "server-only";

import { buildMissingInfoPrompt } from "@/prompts";
import type { AiMissingDecision } from "@/types";
import {
  NotImplementedServiceError,
  type MissingInfoAnalysisService,
} from "../types";

export class GeminiMissingInfoService implements MissingInfoAnalysisService {
  async analyzeGaps(
    projectName: string,
    sourceText: string,
    extractedTitles: string[],
  ): Promise<AiMissingDecision[]> {
    const _prompt = buildMissingInfoPrompt({
      projectName,
      sourceText,
      extractedRequirementTitles: extractedTitles,
    });
    void _prompt;

    throw new NotImplementedServiceError(
      "Gemini missing-information analysis",
      "ai-missing-info",
      "Detect missing decisions and open gaps without fabricating requirements.",
    );
  }
}

export const missingInfoAnalysisService: MissingInfoAnalysisService =
  new GeminiMissingInfoService();
