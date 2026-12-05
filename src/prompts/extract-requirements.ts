import type { SourceType } from "@/types";

export const EXTRACTION_PROMPT_VERSION = "starter-v1";

export interface RequirementExtractionPromptInput {
  projectName: string;
  sourceLabel: string;
  sourceType: SourceType;
  sourceText: string;
}

export function buildRequirementExtractionPrompt(
  input: RequirementExtractionPromptInput,
): string {
  return [
    `You are analyzing source materials for the project "${input.projectName}".`,
    `Source label: ${input.sourceLabel} (type: ${input.sourceType}).`,
    "",
    "Starter instructions (to be finalized by the AI/ML module owner):",
    "1. Extract candidate requirements backed by verbatim source evidence excerpts.",
    "2. Separate AI-confirmed requirements from unclear requirements.",
    "3. Do NOT invent requirements for missing decisions; report gaps under missingDecisions.",
    "4. Score the 4 importance factors (0-10) only; do NOT compute weightedScore.",
    "",
    "Source text:",
    input.sourceText,
  ].join("\n");
}
