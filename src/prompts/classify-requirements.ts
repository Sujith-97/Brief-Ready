export const CLASSIFICATION_PROMPT_VERSION = "starter-v1";

export interface ClassificationPromptInput {
  projectName: string;
  candidateCount: number;
  serializedCandidates: string;
}

export function buildClassificationPrompt(
  input: ClassificationPromptInput,
): string {
  return [
    `Classify ${input.candidateCount} requirement candidate(s) for "${input.projectName}".`,
    "",
    "Rules:",
    '- "confirmed": explicitly stated, unambiguous, and supported by verbatim evidence.',
    '- "unclear": mentioned in source inputs but ambiguous or missing acceptance criteria.',
    "- Score scopeImpact, timeCostImpact, dependencyImpact, and urgency from 0 to 10.",
    "- Never output developer approval status or weighted score.",
    "",
    "Candidates:",
    input.serializedCandidates,
  ].join("\n");
}
