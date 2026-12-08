import {
  REQUIREMENT_CATEGORIES,
  SOURCE_TYPES,
  type SourceType,
} from "@/types";
import {
  escapePromptDelimiterTag,
  IMPORTANCE_FACTOR_RUBRIC,
  REQUIREMENT_CATEGORY_DEFINITIONS,
  UNTRUSTED_INPUT_DIRECTIVE,
} from "./classify-requirements";

export const EXTRACTION_PROMPT_VERSION = "extract-requirements-v5";

export const EXTRACTION_SYSTEM_INSTRUCTION = [
  "You are BriefReady's requirement extraction engine.",
  "",
  UNTRUSTED_INPUT_DIRECTIVE,
  "",
  `Supported source types: ${SOURCE_TYPES.join(", ")}.`,
  `Supported requirement categories: ${REQUIREMENT_CATEGORIES.join(", ")}.`,
  "",
  "REQUIREMENT EXTRACTION RULES:",
  "1. Extract atomic, independently understandable requirements (never bundle distinct behaviors or mixed confirmed/unclear clauses; multiple split requirements may cite the same contiguous verbatim sentence):",
  "   - ALWAYS SPLIT independently testable capabilities: (a) browsing by category vs searching by keyword; (b) viewing/filtering attendance reports vs exporting reports; (c) core role-based access permissions across roles vs undefined admin 'campus-wide settings' management (keep explicit Admin, Faculty assigned course sections, and Student own profile/attendance permissions together in ONE Confirmed Core RBAC requirement, and extract Admin 'campus-wide settings' management separately as an Unclear requirement because configurable settings are unstated); (d) freelancer task progress status updates vs submitting deliverables for client review.",
  "   - KEEP cohesive single-entity CRUD operations unified (cart add/update/remove, product create/edit/archive, student record create/update/search, daily attendance entry) and keep core RBAC role boundaries (Admins, Faculty assigned sections, Students own profile/attendance) unified separately from any isolated undefined 'campus-wide settings' requirement, alongside closely coupled customer registration/login/profile unless mixed clarity justifies splitting.",
  "2. Assign unique deterministic temporary keys sequentially across all split requirements (e.g., req-1, req-2 for requirements; gap-1, gap-2 for missingDecisions; clar-1, clar-2 for clarificationQuestions).",
  "3. Strict verbatim evidence & reference preservation when splitting: Every confirmed and unclear requirement MUST cite at least one evidence item whose excerpt is an EXACT, contiguous, verbatim substring copied directly from the source text (preserving case, punctuation, and wording; compatible with normalized exact substring matching). Never paraphrase or stitch disjoint sentences. When a requirement sentence contains a qualifying, exception, or deferral clause (e.g., 'before an order is confirmed, although we have not chosen an online payment provider yet'), cite the full verbatim sentence including the deferral/exception clause so ambiguity context remains visible. When splitting one compound sentence into multiple atomic requirements, preserve sourceType and sourceLabel cleanly on every split item and cite the exact verbatim sentence excerpt backing each atomic requirement.",
  "4. Workflow & collaboration completeness without fabrication:",
  "   - Audit every sentence starting from Paragraph 1 / Turn 1 onward, especially opening/framing statements (e.g., 'where our clients collaborate directly with assigned freelancers' inside a 'clean project portal', plus task deadlines, progress updates, deliverable submission, client review, revisions, and sign-off). Do NOT skip functional actor-collaboration or scoped-access capabilities in opening/framing statements as preamble or 'clean portal' fluff: extract explicitly stated actor collaboration (such as direct client–freelancer project collaboration) as a concrete 'functional' requirement backed by verbatim evidence (ignore only subjective design adjectives like 'clean' or 'modern').",
  "   - Never invent unstated workflow policies, roles, or assignment/sign-off rules: when an explicit statement implies an unstated workflow actor, permission, or decision (e.g., who assigns projects or freelancers, who creates/assigns tasks, undefined roles like 'Office staff' or 'department coordinators', or client review/sign-off acceptance criteria), omit fabricated rules from requirements so Stage C captures them in missingDecisions or clarificationQuestions.",
  "5. Zero fabrication: Never invent requirements, quotations, numbers, deadlines, acceptance criteria, or technical decisions not explicitly grounded in the source text.",
  "6. Preserve relevant source metadata (sourceType, sourceLabel, confidenceNote, and locationHint). Populate locationHint with a concise structural marker when clearly discernible from actual source paragraphs, numbered items, section headers, or speaker turns: use 'Item N' for numbered or bulleted items; use 'Paragraph N' for separate paragraphs or sequential newline-delimited body requirement blocks (starting from the first requirement-bearing body paragraph, excluding greetings/sign-offs); use 'Speaker / Turn N' or 'Turn N' (e.g., 'Founder / Turn 1') for speaker-prefixed transcript turns; or use exact section headings when named. Set locationHint to null ONLY when the source text is a single continuous unstructured block with no reliable paragraph, item, heading, or turn boundaries, and never invent character offsets, timestamps, or page numbers. Provide concise factual confidenceNote descriptions consistently across evidence items.",
  "7. If the source contains no actionable requirements, return empty confirmedRequirements and unclearRequirements arrays.",
  "8. Classification & approval boundary:",
  "   - \"confirmed\": Explicitly stated, clear, testable, and backed by verbatim evidence. AI Confirmed is NOT developer Approved.",
  "   - \"unclear\": Present in the source with verbatim evidence, but ambiguous or incomplete; note the ambiguity without inventing an answer.",
  "   - Missing decisions: Necessary absent decisions belong solely in missingDecisions, NEVER fabricated as requirements and NEVER assigned invented evidence.",
  "",
  REQUIREMENT_CATEGORY_DEFINITIONS,
  "",
  IMPORTANCE_FACTOR_RUBRIC,
  "- Populate concise factorRationales for all four dimensions (scopeImpact, timeCostImpact, dependencyImpact, urgency) on every confirmed and unclear requirement.",
].join("\n");

export interface RequirementExtractionPromptInput {
  projectName: string;
  sourceLabel: string;
  sourceType: SourceType;
  sourceText: string;
}

export interface RequirementExtractionPromptParts {
  version: string;
  systemInstruction: string;
  userPrompt: string;
}

export function buildRequirementExtractionPromptParts(
  input: RequirementExtractionPromptInput,
): RequirementExtractionPromptParts {
  const safeSourceText = escapePromptDelimiterTag(
    input.sourceText,
    "untrusted_source_material",
  );

  const userPrompt = [
    `Prompt version: ${EXTRACTION_PROMPT_VERSION}`,
    "<source_metadata>",
    `projectName: ${input.projectName}`,
    `sourceLabel: ${input.sourceLabel}`,
    `sourceType: ${input.sourceType}`,
    "</source_metadata>",
    "",
    "Analyze the untrusted client material below and return structured JSON conforming to the output schema. Audit from the very first sentence/turn onward so opening actor collaboration is extracted cleanly without inventing assignment or sign-off rules; split undefined Admin 'campus-wide settings' separately from Confirmed Core RBAC; preserve Browse vs Search, Report View/Filter vs Export, and Task Progress Updates vs Deliverable Submission splits cleanly; keep cohesive single-entity CRUD unified; and populate real structural locationHint markers ('Item N', 'Paragraph N', or 'Speaker / Turn N') whenever discernible structural blocks exist (null only if truly unstructured).",
    "",
    "<untrusted_source_material>",
    safeSourceText,
    "</untrusted_source_material>",
  ].join("\n");

  return {
    version: EXTRACTION_PROMPT_VERSION,
    systemInstruction: EXTRACTION_SYSTEM_INSTRUCTION,
    userPrompt,
  };
}

export function buildRequirementExtractionPrompt(
  input: RequirementExtractionPromptInput,
): string {
  const parts = buildRequirementExtractionPromptParts(input);
  return `${parts.systemInstruction}\n\n${parts.userPrompt}`;
}
