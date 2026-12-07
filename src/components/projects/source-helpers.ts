import {
  normalizeSourceLabel,
  normalizeSourceText,
  type UpdateProjectSourceInput,
} from "@/lib/validation";
import type { ClientInstructionSourceType, ProjectSource } from "@/types";

export interface SourceDraftValues {
  sourceType: ClientInstructionSourceType;
  sourceLabel: string;
  rawText: string;
}

export type PartialSourceUpdatePayloadResult =
  | { hasChanges: false }
  | {
      hasChanges: true;
      payload: Omit<UpdateProjectSourceInput, "projectId">;
    };

/**
 * Upserts a source into workspace state by its immutable database ID so
 * idempotent replay responses and partial updates never create duplicate cards.
 */
export function upsertProjectSource(
  existingSources: readonly ProjectSource[],
  incomingSource: ProjectSource,
): ProjectSource[] {
  const existingIndex = existingSources.findIndex(
    (source) => source.id === incomingSource.id,
  );
  if (existingIndex === -1) {
    return [incomingSource, ...existingSources];
  }

  return existingSources.map((source) =>
    source.id === incomingSource.id ? incomingSource : source,
  );
}

/**
 * Checks if a candidate source matches an already-saved source under the exact
 * canonical deduplication tuple `(sourceType, trimmedLabel, trimmedText)`.
 */
export function findMatchingExistingSource(
  existingSources: readonly ProjectSource[],
  candidate: SourceDraftValues,
): ProjectSource | undefined {
  const normalizedLabel = normalizeSourceLabel(candidate.sourceLabel);
  const normalizedText = normalizeSourceText(candidate.rawText);

  return existingSources.find(
    (source) =>
      source.sourceType === candidate.sourceType &&
      source.sourceLabel === normalizedLabel &&
      source.rawText === normalizedText,
  );
}

/**
 * Computes a minimal partial update payload containing only normalized fields
 * that actually changed relative to the saved source snapshot.
 */
export function buildPartialSourceUpdatePayload(
  original: ProjectSource,
  draft: SourceDraftValues,
): PartialSourceUpdatePayloadResult {
  const normalizedLabel = normalizeSourceLabel(draft.sourceLabel);
  const normalizedText = normalizeSourceText(draft.rawText);

  const payload: Omit<UpdateProjectSourceInput, "projectId"> = {
    sourceId: original.id,
  };

  let hasChanges = false;
  if (draft.sourceType !== original.sourceType) {
    payload.sourceType = draft.sourceType;
    hasChanges = true;
  }
  if (normalizedLabel !== original.sourceLabel) {
    payload.sourceLabel = normalizedLabel;
    hasChanges = true;
  }
  if (normalizedText !== original.rawText) {
    payload.rawText = normalizedText;
    hasChanges = true;
  }

  return hasChanges ? { hasChanges: true, payload } : { hasChanges: false };
}

export function isProvenanceImmutabilityError(
  status: number,
  message?: string,
): boolean {
  if (status !== 409 || !message) {
    return false;
  }

  return /analysis runs|requirement evidence|immutable/i.test(message);
}

export function formatProvenanceImmutabilityNotice(
  serverMessage?: string,
): string {
  const detail = serverMessage?.trim()
    ? serverMessage.trim()
    : "Sources already referenced by analysis runs or requirement evidence cannot be modified.";

  return `${detail} Add a new source entry if updated client instructions have arrived.`;
}
