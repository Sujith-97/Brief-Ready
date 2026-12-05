import "server-only";

import { buildClassificationPrompt } from "@/prompts";
import type { AiExtractedRequirement } from "@/types";
import {
  NotImplementedServiceError,
  type RequirementClassificationService,
} from "../types";

export class GeminiClassificationService
  implements RequirementClassificationService
{
  async classifyAndScoreFactors(
    projectName: string,
    candidates: AiExtractedRequirement[],
  ): Promise<AiExtractedRequirement[]> {
    const _prompt = buildClassificationPrompt({
      projectName,
      candidateCount: candidates.length,
      serializedCandidates: JSON.stringify(candidates),
    });
    void _prompt;

    throw new NotImplementedServiceError(
      "Gemini requirement classification",
      "ai-classification",
      "Classify candidates as confirmed vs unclear and return the four importance factor ratings.",
    );
  }
}

export const requirementClassificationService: RequirementClassificationService =
  new GeminiClassificationService();
