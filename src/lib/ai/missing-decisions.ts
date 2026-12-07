import "server-only";

import type {
  AiClarificationQuestion,
  AiMissingDecision,
  MissingInfoSeverity,
} from "@/types";

/**
 * Authoritative stage ownership in BriefReady's multi-stage AI pipeline:
 * - Stage B owns classified requirements (`confirmedRequirements`, `unclearRequirements`),
 *   categories, ambiguity notes, verbatim evidence, and factor ratings.
 * - Stage C owns `missingDecisions` and `clarificationQuestions`.
 *
 * Non-authoritative missing decisions from earlier stages are discarded rather than
 * concatenated, and semantic deduplication runs over Stage C outputs so reworded
 * duplicate gaps representing the same underlying decision are consolidated cleanly.
 */
const SEVERITY_RANK: Record<MissingInfoSeverity, number> = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

const STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "been",
  "between",
  "by",
  "can",
  "choice",
  "choose",
  "chosen",
  "clarification",
  "clarify",
  "close",
  "closed",
  "complete",
  "completed",
  "completion",
  "concern",
  "concerns",
  "concrete",
  "criteria",
  "criterion",
  "decide",
  "decided",
  "decision",
  "decisions",
  "define",
  "defined",
  "defining",
  "definition",
  "detail",
  "details",
  "determine",
  "determined",
  "do",
  "does",
  "during",
  "each",
  "end",
  "establish",
  "established",
  "exact",
  "feature",
  "features",
  "for",
  "from",
  "gap",
  "gaps",
  "general",
  "get",
  "gets",
  "governance",
  "guide",
  "guideline",
  "guidelines",
  "handling",
  "has",
  "have",
  "how",
  "identified",
  "implement",
  "implementation",
  "in",
  "include",
  "included",
  "including",
  "into",
  "is",
  "it",
  "its",
  "lack",
  "lacking",
  "long",
  "made",
  "make",
  "making",
  "manage",
  "management",
  "material",
  "matter",
  "mechanism",
  "mechanisms",
  "method",
  "methods",
  "missing",
  "mode",
  "must",
  "need",
  "needed",
  "needs",
  "no",
  "not",
  "of",
  "on",
  "one",
  "only",
  "open",
  "operational",
  "or",
  "other",
  "out",
  "over",
  "particular",
  "pending",
  "per",
  "plan",
  "policy",
  "policies",
  "portal",
  "post",
  "procedure",
  "procedures",
  "process",
  "processes",
  "project",
  "projects",
  "provided",
  "question",
  "questions",
  "regarding",
  "related",
  "remain",
  "remains",
  "require",
  "required",
  "requirement",
  "requirements",
  "requires",
  "resolved",
  "rule",
  "rules",
  "select",
  "selected",
  "selection",
  "setting",
  "settings",
  "setup",
  "should",
  "specific",
  "specified",
  "specify",
  "specifying",
  "standard",
  "stated",
  "still",
  "strategy",
  "such",
  "support",
  "supported",
  "system",
  "team",
  "that",
  "the",
  "their",
  "them",
  "there",
  "these",
  "this",
  "though",
  "through",
  "to",
  "topic",
  "unclear",
  "undecided",
  "undefined",
  "unknown",
  "unresolved",
  "unspecified",
  "until",
  "used",
  "using",
  "what",
  "when",
  "whether",
  "which",
  "while",
  "who",
  "whose",
  "will",
  "with",
  "within",
  "without",
  "work",
  "workflow",
  "workflows",
  "workspace",
  "workspaces",
]);

const CANONICAL_SYNONYMS: Record<string, string> = {
  // Files, uploads & retention
  file: "file",
  files: "file",
  upload: "file",
  uploads: "file",
  uploaded: "file",
  asset: "file",
  assets: "file",
  attachment: "file",
  attachments: "file",
  document: "file",
  documents: "file",
  retain: "retention",
  retained: "retention",
  retaining: "retention",
  retention: "retention",
  lifespan: "retention",
  lifetime: "retention",
  ttl: "retention",
  expiry: "retention",
  expiration: "retention",
  expire: "retention",
  purge: "retention",
  cleanup: "retention",
  delete: "retention",
  deleted: "retention",
  deletion: "retention",
  archival: "retention",
  archive: "retention",
  archived: "retention",
  duration: "retention",
  keep: "retention",
  kept: "retention",
  store: "storage",
  stored: "storage",
  storage: "storage",
  // Payments
  payment: "payment",
  payments: "payment",
  pay: "payment",
  paying: "payment",
  billing: "payment",
  gateway: "provider",
  gateways: "provider",
  processor: "provider",
  processors: "provider",
  provider: "provider",
  providers: "provider",
  merchant: "provider",
  merchants: "provider",
  vendor: "provider",
  vendors: "provider",
  // Shipping & delivery
  shipping: "delivery",
  delivery: "delivery",
  ship: "delivery",
  freight: "delivery",
  carrier: "carrier",
  carriers: "carrier",
  region: "region",
  regions: "region",
  zone: "region",
  zones: "region",
  geographic: "region",
  country: "region",
  countries: "region",
  rate: "rate",
  rates: "rate",
  fee: "rate",
  fees: "rate",
  charge: "rate",
  charges: "rate",
  // Notifications
  notify: "notification",
  notified: "notification",
  notification: "notification",
  notifications: "notification",
  alert: "notification",
  alerts: "notification",
  channel: "channel",
  channels: "channel",
  medium: "channel",
  // Corrections & approvals
  approve: "approval",
  approved: "approval",
  approval: "approval",
  approver: "approval",
  approvers: "approval",
  correct: "correction",
  correction: "correction",
  corrections: "correction",
  edit: "correction",
  edits: "correction",
  modify: "correction",
  adjustment: "correction",
  adjustments: "correction",
  retroactive: "correction",
  cutoff: "time_window",
  window: "time_window",
  windows: "time_window",
  // Revisions, formats & statuses
  revision: "revision",
  revisions: "revision",
  rework: "revision",
  round: "revision",
  rounds: "revision",
  limit: "limit",
  limits: "limit",
  threshold: "threshold",
  thresholds: "threshold",
  percentage: "threshold",
  export: "export",
  exports: "export",
  extension: "format",
  extensions: "format",
  mimetype: "format",
  mimetypes: "format",
  filetype: "format",
  filetypes: "format",
  format: "format",
  formats: "format",
  size: "size",
  sizes: "size",
  filesize: "size",
  mb: "size",
  gb: "size",
  quota: "quota",
  quotas: "quota",
  capacity: "quota",
  cap: "limit",
  caps: "limit",
  maximum: "limit",
  max: "limit",
  restriction: "limit",
  restrictions: "limit",
  status: "status",
  statuses: "status",
  state: "status",
  states: "status",
  transition: "status",
  transitions: "status",
  lifecycle: "status",
  cycle: "revision",
  cycles: "revision",
  iteration: "revision",
  iterations: "revision",
};

function stemToken(token: string): string {
  if (token.length > 4 && token.endsWith("ies")) {
    return `${token.slice(0, -3)}y`;
  }
  if (token.length > 4 && token.endsWith("ing")) {
    return token.slice(0, -3);
  }
  if (token.length > 3 && token.endsWith("s") && !token.endsWith("ss")) {
    return token.slice(0, -1);
  }
  return token;
}

export function extractSemanticConceptTokens(text: string): Set<string> {
  const normalized = text
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

  if (!normalized) {
    return new Set();
  }

  const concepts = new Set<string>();
  for (const rawToken of normalized.split(/\s+/)) {
    if (!rawToken || STOPWORDS.has(rawToken)) {
      continue;
    }

    const mapped = CANONICAL_SYNONYMS[rawToken];
    if (mapped) {
      concepts.add(mapped);
      continue;
    }

    const stemmed = stemToken(rawToken);
    if (STOPWORDS.has(stemmed)) {
      continue;
    }

    concepts.add(CANONICAL_SYNONYMS[stemmed] ?? stemmed);
  }

  return concepts;
}

function computeSetStats(a: Set<string>, b: Set<string>): {
  intersectionSize: number;
  overlapCoeff: number;
  jaccard: number;
} {
  if (a.size === 0 || b.size === 0) {
    return { intersectionSize: 0, overlapCoeff: 0, jaccard: 0 };
  }

  let intersectionSize = 0;
  for (const item of a) {
    if (b.has(item)) {
      intersectionSize += 1;
    }
  }

  const unionSize = a.size + b.size - intersectionSize;
  return {
    intersectionSize,
    overlapCoeff: intersectionSize / Math.min(a.size, b.size),
    jaccard: unionSize === 0 ? 0 : intersectionSize / unionSize,
  };
}

function sharesRequirementScope(
  a: AiMissingDecision,
  b: AiMissingDecision,
): boolean {
  if (
    a.relatedRequirementTempKeys.length === 0 ||
    b.relatedRequirementTempKeys.length === 0
  ) {
    return true;
  }

  const setA = new Set(a.relatedRequirementTempKeys);
  return b.relatedRequirementTempKeys.some((key) => setA.has(key));
}

function hasDistinctFileGovernanceAspects(
  a: Set<string>,
  b: Set<string>,
): boolean {
  const isPureRetentionA =
    a.has("retention") && !(a.has("format") || a.has("size") || a.has("quota"));
  const isPureRetentionB =
    b.has("retention") && !(b.has("format") || b.has("size") || b.has("quota"));
  const isUploadConstraintA =
    (a.has("format") || a.has("size") || a.has("quota") || a.has("limit")) &&
    !a.has("retention");
  const isUploadConstraintB =
    (b.has("format") || b.has("size") || b.has("quota") || b.has("limit")) &&
    !b.has("retention");

  return (
    (isPureRetentionA && isUploadConstraintB) ||
    (isPureRetentionB && isUploadConstraintA)
  );
}

/**
 * Determines whether two missing decisions represent the same underlying gap
 * using normalized semantic concepts across titles and full context rather than
 * relying solely on exact string matching.
 */
export function areMissingDecisionsEquivalent(
  a: AiMissingDecision,
  b: AiMissingDecision,
): boolean {
  const titleA = extractSemanticConceptTokens(a.title);
  const titleB = extractSemanticConceptTokens(b.title);
  const titleStats = computeSetStats(titleA, titleB);

  const fullA = extractSemanticConceptTokens(`${a.title} ${a.description}`);
  const fullB = extractSemanticConceptTokens(`${b.title} ${b.description}`);
  const fullStats = computeSetStats(fullA, fullB);

  if (hasDistinctFileGovernanceAspects(fullA, fullB)) {
    return false;
  }

  if (titleA.size > 0 && titleB.size > 0) {
    // Identical or near-identical canonical titles (e.g. "File Retention Policy" vs "File Retention and Storage Policy")
    if (titleStats.jaccard >= 0.6 && titleStats.intersectionSize >= 2) {
      return true;
    }

    // Reworded title sharing strong core concept alignment + matching full context
    if (
      titleStats.overlapCoeff >= 0.6 &&
      titleStats.jaccard >= 0.45 &&
      fullStats.jaccard >= 0.35 &&
      sharesRequirementScope(a, b)
    ) {
      return true;
    }
  }

  // Distinct title phrasing describing the same underlying decision in descriptions
  if (
    fullStats.intersectionSize >= 2 &&
    fullStats.jaccard >= 0.55 &&
    sharesRequirementScope(a, b)
  ) {
    return true;
  }

  return false;
}

function preserveUnexpectedEvidence(
  target: AiMissingDecision,
  sources: AiMissingDecision[],
): AiMissingDecision {
  for (const src of sources) {
    const runtimeEvidence = (src as { evidence?: unknown }).evidence;
    if (runtimeEvidence !== undefined && runtimeEvidence !== null) {
      return Object.assign(target, { evidence: runtimeEvidence });
    }
  }
  return target;
}

function mergeTwoMissingDecisions(
  primary: AiMissingDecision,
  duplicate: AiMissingDecision,
): AiMissingDecision {
  const severity: MissingInfoSeverity =
    SEVERITY_RANK[duplicate.severity] > SEVERITY_RANK[primary.severity]
      ? duplicate.severity
      : primary.severity;

  const relatedRequirementTempKeys = [
    ...new Set([
      ...primary.relatedRequirementTempKeys,
      ...duplicate.relatedRequirementTempKeys,
    ]),
  ];

  const description =
    duplicate.description.trim().length > primary.description.trim().length
      ? duplicate.description
      : primary.description;

  const impactSummary =
    duplicate.impactSummary.trim().length > primary.impactSummary.trim().length
      ? duplicate.impactSummary
      : primary.impactSummary;

  return preserveUnexpectedEvidence(
    {
      tempKey: primary.tempKey,
      title: primary.title,
      description,
      impactSummary,
      severity,
      relatedRequirementTempKeys,
      suggestedQuestion: primary.suggestedQuestion,
    },
    [primary, duplicate],
  );
}

export interface DeduplicatedMissingInfoResult {
  missingDecisions: AiMissingDecision[];
  clarificationQuestions: AiClarificationQuestion[];
  mergedDuplicatePairs: Array<{
    keptTempKey: string;
    droppedTempKey: string;
    keptTitle: string;
    droppedTitle: string;
  }>;
}

/**
 * Deduplicates semantically equivalent missing decisions, unions valid requirement
 * references, preserves genuinely distinct decisions, and remaps clarification
 * question targets so referential integrity remains intact.
 */
export function deduplicateMissingDecisions(
  decisions: AiMissingDecision[],
  clarificationQuestions: AiClarificationQuestion[],
): DeduplicatedMissingInfoResult {
  const canonical: AiMissingDecision[] = [];
  const tempKeyRemap = new Map<string, string>();
  const mergedDuplicatePairs: DeduplicatedMissingInfoResult["mergedDuplicatePairs"] =
    [];

  for (const decision of decisions) {
    const matchIndex = canonical.findIndex((existing) =>
      areMissingDecisionsEquivalent(existing, decision),
    );

    if (matchIndex === -1) {
      canonical.push(
        preserveUnexpectedEvidence(
          {
            tempKey: decision.tempKey,
            title: decision.title,
            description: decision.description,
            impactSummary: decision.impactSummary,
            severity: decision.severity,
            relatedRequirementTempKeys: [
              ...new Set(decision.relatedRequirementTempKeys),
            ],
            suggestedQuestion: decision.suggestedQuestion,
          },
          [decision],
        ),
      );
      continue;
    }

    const existing = canonical[matchIndex]!;
    canonical[matchIndex] = mergeTwoMissingDecisions(existing, decision);
    tempKeyRemap.set(decision.tempKey, existing.tempKey);
    mergedDuplicatePairs.push({
      keptTempKey: existing.tempKey,
      droppedTempKey: decision.tempKey,
      keptTitle: existing.title,
      droppedTitle: decision.title,
    });
  }

  const remappedQuestions: AiClarificationQuestion[] = [];
  for (const question of clarificationQuestions) {
    const remappedTarget =
      question.targetMissingDecisionTempKey !== null
        ? (tempKeyRemap.get(question.targetMissingDecisionTempKey) ??
          question.targetMissingDecisionTempKey)
        : null;

    const normalizedQuestion: AiClarificationQuestion = {
      ...question,
      targetMissingDecisionTempKey: remappedTarget,
    };

    const qTokens = extractSemanticConceptTokens(normalizedQuestion.question);
    const isNearDuplicateQuestion = remappedQuestions.some((existing) => {
      if (
        existing.targetMissingDecisionTempKey !==
          normalizedQuestion.targetMissingDecisionTempKey ||
        existing.targetRequirementTempKey !==
          normalizedQuestion.targetRequirementTempKey
      ) {
        return false;
      }
      const existingTokens = extractSemanticConceptTokens(existing.question);
      return computeSetStats(existingTokens, qTokens).jaccard >= 0.75;
    });

    if (!isNearDuplicateQuestion) {
      remappedQuestions.push(normalizedQuestion);
    }
  }

  return {
    missingDecisions: canonical,
    clarificationQuestions: remappedQuestions,
    mergedDuplicatePairs,
  };
}
