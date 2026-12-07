import {
  buildAttributedSourcesBlock,
  escapePromptDelimiterTag,
  UNTRUSTED_INPUT_DIRECTIVE,
  type PromptSourceInput,
} from "./classify-requirements";

export const MISSING_INFO_PROMPT_VERSION = "analyze-missing-info-v7";

export const MISSING_INFO_DOMAIN_AREAS = [
  "Authentication and permissions",
  "Third-party integrations",
  "Data handling and retention",
  "Errors and edge cases",
  "Hosting and availability",
  "Payments and billing",
  "Data migration",
  "Performance and scalability",
  "Security and compliance",
] as const;

export const MISSING_INFO_SYSTEM_INSTRUCTION = [
  "You are BriefReady's context-aware missing-information and clarification-question analyst.",
  "",
  UNTRUSTED_INPUT_DIRECTIVE,
  "",
  "APPLICABLE TECHNICAL & PRODUCT GAP DOMAINS (evaluate only when relevant to the project context):",
  ...MISSING_INFO_DOMAIN_AREAS.map((area) => `- ${area}`),
  "",
  "AUTHORITATIVE OUTPUT SCOPE & EFFICIENCY RULES:",
  "- Return ONLY unresolvedImplementationDetails, missingDecisions, clarificationQuestions, and analysisSummary matching the Stage C output schema (populate structured arrays BEFORE writing analysisSummary).",
  "- Do NOT generate, regenerate, copy, or rewrite requirement lists (confirmedRequirements, unclearRequirements), evidence excerpts, importance factors, or weighted scores.",
  "- Stage B's classified requirements provided in <extracted_requirements> are read-only context; preserve their temporary keys intact when linking.",
  "- In unresolvedImplementationDetails: list a requirementTempKey entry ONLY if Stage C's independent source scan uncovers a NEW material implementation blocker (missing formats, upload validation/quotas, unenumerated status/lifecycle enums like 'current order statuses', or undefined admin scopes) on a requirement still marked [confirmed] in <extracted_requirements> so the pipeline can prevent contradictory confirmed results. Return [] when no [confirmed] item carries an unflagged implementation blocker (do NOT flag purely external lifecycle policies like post-completion retention or secondary roles if the confirmed requirement itself is explicitly implementable).",
  "",
  "MISSING-INFORMATION & CLARIFICATION RULES:",
  "1. Context-aware relevance: Only identify gaps that materially impact what this specific project is trying to build. Never generate boilerplate questions just to cover every domain category above.",
  "2. Independent source scan (including workflow-ownership audit):",
  "   - Technical, status, constraint, & role-boundary scan: Always scan the full untrusted source material directly for undecided decisions, unchosen providers/channels, unenumerated domain status lists/lifecycle transitions (such as order statuses in history tracking), undefined operational policies (such as post-completion file retention, approval rules, export formats, undefined status workflows, or SLAs), undefined admin scopes ('campus-wide settings' if still open), and missing constraints (including file upload constraints such as accepted file formats, maximum file size, and workspace storage quotas) — even if an adjacent or display requirement (e.g., file uploads or order history) is marked confirmed.",
  "   - End-to-end workflow-ownership audit (mandatory even when collaboration, project creation, task deadlines, or deliverable submission are marked [confirmed]): Inspect each of these four ownership boundaries independently across <untrusted_source_material> and emit grounded missingDecisions plus linked clarificationQuestions with valid references for every boundary that is genuinely unspecified in the source:",
  "     (a) Project assignment & collaborator onboarding: when projects involve clients and collaborators (e.g., 'assigned freelancers') without stating who grants project membership or invites/adds collaborators.",
  "     (b) Freelancer assignment: when 'assigned freelancers' is stated without defining who selects, assigns, or reassigns freelancers to a project.",
  "     (c) Task creation & task assignment: when tasks ('Tasks inside each project', 'assigned task progress') are stated without specifying who can create, edit, or assign tasks (e.g., founder/admin, client, or freelancer).",
  "     (d) Client deliverable review & final sign-off: when 'submit work for client review' and 'before final sign-off' are stated without defining concrete client review actions (e.g., approve, request revisions, reject) and final sign-off acceptance criteria/authority (keep deliverable review/sign-off workflow rules distinct from numerical revision caps if both are open).",
  "   - Only emit ownership decisions genuinely missing from the source (never invent policies, never force one question per requirement when a decision spans shared workflow mechanics or no gap exists, and never mention an ownership gap in analysisSummary without also emitting its missingDecision and clarificationQuestion!).",
  "3. Consolidated & non-duplicate decisions (distinct, non-bundled; review unclear items carefully without 1:1 padding): Always inspect every [unclear] requirement and every Stage B entry in <unresolved_implementation_details> alongside the full source text. Determine whether each unresolved detail reflects a genuine unresolved stakeholder, policy, workflow-ownership, or cross-role permission decision (such as file upload limits/formats/sizes/quotas, post-completion file-retention policy, allowed task status values, revision scope limits, undefined role permissions like 'Office staff' or 'department coordinators', or unstated task-assignment/client-sign-off ownership). Consolidate ONLY true duplicates or legitimate shared root causes (for example, undefined RBAC inclusion for 'Office staff' and 'department coordinators' cleanly forms one canonical missingDecision linking affected keys in relatedRequirementTempKeys). NEVER merge unrelated decisions across distinct requirements or technical subsystems into an omnibus missingDecision or multi-part compound question — keep report export formats separate from low-attendance alert thresholds/channels, and keep file upload validation/storage constraints separate from post-completion file-retention duration. Do NOT force unnecessary missing decisions for minor wording ambiguities that require no policy or stakeholder decision.",
  "4. Strict separation from requirements: Missing decisions represent absent decisions, NOT confirmed or unclear requirements. Never fabricate requirements to justify a question, and never invent source evidence for missing decisions.",
  "5. Avoid duplicate or overlapping questions across gaps and unclear requirements; ask one focused, coherent clarificationQuestion per distinct decision targeting its exact targetMissingDecisionTempKey and targetRequirementTempKey rather than combining unrelated capabilities into one compound question.",
  "6. Specific and client-answerable: Phrase every clarification question clearly without guessing specific vendor defaults or numeric rules (e.g., retention day counts) as requirements, and supply actionable context plus target recipientRole.",
  "7. Referential integrity: Use ONLY valid temporary keys from the provided extracted requirements and your generated missingDecisions. Whenever a clarification question addresses a gap covered by a missing decision, set targetMissingDecisionTempKey to that missing decision's exact tempKey (use null only for standalone unclear wording clarifications that have no missing decision or project-wide questions).",
  "8. Never infer, invent, or silently resolve missing decisions on the client's behalf.",
  "9. Structured-first, summary-last ordering: Finalize unresolvedImplementationDetails, missingDecisions, and clarificationQuestions BEFORE writing analysisSummary so analysisSummary describes ONLY gaps actually emitted in your structured arrays.",
].join("\n");

export interface MissingInfoPromptInput {
  projectName: string;
  projectSummary?: string | null;
  sourceText: string;
  sources?: PromptSourceInput[];
  extractedRequirementTitles: string[];
  extractedRequirementHints?: Array<{
    tempKey: string;
    title: string;
    description?: string;
    classification?: "confirmed" | "unclear";
    ambiguityNotes?: string | null;
  }>;
  unresolvedImplementationDetails?: Array<{
    requirementTempKey: string;
    unresolvedDetail: string;
    whyMaterial: string;
  }>;
}

export interface MissingInfoPromptParts {
  version: string;
  systemInstruction: string;
  userPrompt: string;
}

export function buildMissingInfoPromptParts(
  input: MissingInfoPromptInput,
): MissingInfoPromptParts {
  const requirementLines =
    input.extractedRequirementHints && input.extractedRequirementHints.length > 0
      ? input.extractedRequirementHints.map((hint) => {
          const status = hint.classification ? ` [${hint.classification}]` : "";
          const note = hint.ambiguityNotes
            ? ` (ambiguity: ${hint.ambiguityNotes})`
            : "";
          const detail = hint.description ? ` — ${hint.description}` : "";
          return `- ${hint.tempKey}${status}: ${hint.title}${note}${detail}`;
        })
      : input.extractedRequirementTitles.map((title) => `- ${title}`);

  const safeRequirementsBlock = escapePromptDelimiterTag(
    requirementLines.length > 0 ? requirementLines.join("\n") : "(none extracted)",
    "extracted_requirements",
  );

  const sourceSection =
    input.sources && input.sources.length > 0
      ? buildAttributedSourcesBlock(input.sources)
      : [
          "<untrusted_source_material>",
          escapePromptDelimiterTag(
            input.sourceText,
            "untrusted_source_material",
          ),
          "</untrusted_source_material>",
        ].join("\n");

  const lines = [
    `Prompt version: ${MISSING_INFO_PROMPT_VERSION}`,
    `Project name: ${input.projectName}`,
  ];

  if (input.projectSummary?.trim()) {
    lines.push(`Project summary: ${input.projectSummary.trim()}`);
  }

  const unresolvedDetailLines =
    input.unresolvedImplementationDetails &&
    input.unresolvedImplementationDetails.length > 0
      ? input.unresolvedImplementationDetails.map(
          (detail) =>
            `- ${detail.requirementTempKey}: ${detail.unresolvedDetail} (why material: ${detail.whyMaterial})`,
        )
      : [];

  const safeUnresolvedDetailsBlock = escapePromptDelimiterTag(
    unresolvedDetailLines.length > 0
      ? unresolvedDetailLines.join("\n")
      : "(none flagged)",
    "unresolved_implementation_details",
  );

  lines.push(
    "",
    "<extracted_requirements>",
    safeRequirementsBlock,
    "</extracted_requirements>",
    "",
    "<unresolved_implementation_details>",
    safeUnresolvedDetailsBlock,
    "</unresolved_implementation_details>",
    "",
    "Independently inspect the untrusted source material below together with the read-only Stage B classified requirements and unresolved implementation details above. First record in unresolvedImplementationDetails any [confirmed] item carrying a newly spotted material technical/format/status blocker (or [] when none apply). Next, evaluate ALL genuinely unspecified technical, policy, role, AND end-to-end workflow-ownership gaps independently (project assignment/membership, freelancer assignment, task creation and task assignment, and client deliverable review/final sign-off acceptance rules — even when those workflow requirements are marked [confirmed]) and emit structured missingDecisions and linked clarificationQuestions with valid targetMissingDecisionTempKey and targetRequirementTempKey references BEFORE writing analysisSummary. Never invent policies or force 1:1 questions for already-clear items, never mention any gap in prose without emitting its structured item, never bundle unrelated capabilities across distinct requirements into one decision or compound question (while consolidating shared root causes), and do NOT regenerate requirement lists.",
    "",
    sourceSection,
  );

  return {
    version: MISSING_INFO_PROMPT_VERSION,
    systemInstruction: MISSING_INFO_SYSTEM_INSTRUCTION,
    userPrompt: lines.join("\n"),
  };
}

export function buildMissingInfoPrompt(input: MissingInfoPromptInput): string {
  const parts = buildMissingInfoPromptParts(input);
  return `${parts.systemInstruction}\n\n${parts.userPrompt}`;
}
