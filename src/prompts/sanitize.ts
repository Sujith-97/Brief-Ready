export function sanitizeUntrustedPromptBlock(text: string): string {
  return text
    .replace(/<\/?UNTRUSTED_SOURCE_MATERIAL>/gi, "[REDACTED_DELIMITER]")
    .replace(/<\/?UNTRUSTED_CONTEXT>/gi, "[REDACTED_DELIMITER]")
    .replace(/<\/?PASS1_EXTRACTION_JSON>/gi, "[REDACTED_DELIMITER]")
    .trim();
}
