export const MISSING_INFO_PROMPT_VERSION = "starter-v1";

export interface MissingInfoPromptInput {
  projectName: string;
  sourceText: string;
  extractedRequirementTitles: string[];
}

export function buildMissingInfoPrompt(input: MissingInfoPromptInput): string {
  return [
    `Identify missing decisions and open questions for "${input.projectName}".`,
    "",
    "Rules:",
    "- Report missing decisions separately as missingDecisions (never invent requirements).",
    "- Generate targeted, stakeholder-ready clarification questions with context.",
    "",
    "Already extracted requirement titles:",
    ...input.extractedRequirementTitles.map((title) => `- ${title}`),
    "",
    "Source material:",
    input.sourceText,
  ].join("\n");
}
