import { describe, expect, it } from "vitest";
import { SAMPLE_AI_ANALYSIS_FIXTURE } from "@/lib/gemini/fixtures/sample-analysis";
import {
  GeminiConfigurationError,
  GeminiError,
  GeminiGroundingError,
  GeminiInvalidOutputError,
  GeminiTimeoutError,
  GeminiUpstreamError,
} from "@/lib/gemini/errors";
import {
  assertAnalysisGrounded,
  isExcerptGroundedInSource,
  normalizeGroundingText,
  validateAnalysisGrounding,
} from "@/lib/gemini/grounding";
import type { AiAnalysisStructuredOutput } from "@/types";

const BASE_SOURCE_TEXT = [
  "Kickoff Discovery Call Notes:",
  "Every client account needs Admin and Client Viewer permissions from day one.",
  "",
  "Client Follow-up Email:",
  "Finance will also want some kind of monthly export of invoices.",
  'Data residency must remain in "EU-West" for compliance.',
  "Café billing dashboard must support UTF-8 labels.",
].join("\n");

function cloneFixture(): AiAnalysisStructuredOutput {
  return structuredClone(SAMPLE_AI_ANALYSIS_FIXTURE);
}

describe("Gemini deterministic evidence grounding & integrity validation", () => {
  describe("valid evidence matching", () => {
    it("accepts exact verbatim substring matches across confirmed, unclear, and missing decisions", () => {
      const analysis = cloneFixture();
      const result = validateAnalysisGrounding(analysis, BASE_SOURCE_TEXT);

      expect(result.valid).toBe(true);
      expect(result.issues).toEqual([]);
      expect(assertAnalysisGrounded(analysis, BASE_SOURCE_TEXT)).toBe(analysis);
    });

    it("accepts multiple verbatim evidence excerpts on a single requirement", () => {
      const analysis = cloneFixture();
      analysis.confirmedRequirements[0]?.evidence.push({
        sourceType: "document",
        sourceLabel: "Compliance Addendum",
        excerpt: 'Data residency must remain in "EU-West" for compliance.',
        locationHint: "Line 6",
        confidenceNote: "Explicit constraint.",
      });

      const result = validateAnalysisGrounding(analysis, BASE_SOURCE_TEXT);
      expect(result.valid).toBe(true);
      expect(result.issues).toEqual([]);
    });

    it("accepts harmless whitespace and tab differences", () => {
      const messySource =
        "  Every   client\taccount   needs Admin and Client Viewer permissions from day one.  \n" +
        "\t  Finance will   also want some kind of monthly export of invoices.  ";
      const analysis = cloneFixture();

      const result = validateAnalysisGrounding(analysis, messySource);
      expect(result.valid).toBe(true);
    });

    it("accepts line-break differences (CRLF vs LF vs wrapped spaces) and NFC Unicode normalization", () => {
      const wrappedSource =
        "Every client account needs\r\nAdmin and Client Viewer\r\npermissions from day one.\n" +
        "Finance will also want\r\nsome kind of monthly export of invoices.\n" +
        "Cafe\u0301 billing dashboard must support UTF-8 labels.";

      const analysis = cloneFixture();
      analysis.confirmedRequirements[0]!.evidence.push({
        sourceType: "note",
        sourceLabel: "UI Note",
        excerpt: "Caf\u00E9 billing dashboard must support UTF-8 labels.",
        locationHint: null,
        confidenceNote: null,
      });

      const result = validateAnalysisGrounding(analysis, wrappedSource);
      expect(result.valid).toBe(true);
      expect(normalizeGroundingText("  Cafe\u0301\r\n\tnotes  ")).toBe(
        "Caf\u00E9 notes",
      );
    });
  });

  describe("invalid evidence rejection", () => {
    it("rejects fabricated evidence that does not appear in source text", () => {
      const analysis = cloneFixture();
      analysis.confirmedRequirements[0]!.evidence[0]!.excerpt =
        "Portal users must authenticate via hardware FIDO2 security keys.";

      const result = validateAnalysisGrounding(analysis, BASE_SOURCE_TEXT);
      expect(result.valid).toBe(false);
      expect(result.issues).toEqual([
        expect.objectContaining({
          code: "UNGROUNDED_EVIDENCE_EXCERPT",
          targetType: "requirement",
          tempKey: "req-1",
          evidenceIndex: 0,
        }),
      ]);
    });

    it("rejects empty or whitespace-only evidence excerpts", () => {
      const analysis = cloneFixture();
      analysis.unclearRequirements[0]!.evidence[0]!.excerpt = "   \n\t  ";

      const result = validateAnalysisGrounding(analysis, BASE_SOURCE_TEXT);
      expect(result.valid).toBe(false);
      expect(result.issues).toEqual([
        expect.objectContaining({
          code: "EMPTY_EVIDENCE_EXCERPT",
          targetType: "requirement",
          tempKey: "req-2",
          evidenceIndex: 0,
        }),
      ]);
    });

    it("rejects confirmed requirements with missing evidence", () => {
      const analysis = cloneFixture();
      analysis.confirmedRequirements[0]!.evidence = [];

      const result = validateAnalysisGrounding(analysis, BASE_SOURCE_TEXT);
      expect(result.valid).toBe(false);
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          code: "MISSING_EVIDENCE",
          targetType: "requirement",
          tempKey: "req-1",
        }),
      );
    });

    it("rejects unclear requirements with missing evidence", () => {
      const analysis = cloneFixture();
      analysis.unclearRequirements[0]!.evidence = [];

      const result = validateAnalysisGrounding(analysis, BASE_SOURCE_TEXT);
      expect(result.valid).toBe(false);
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          code: "MISSING_EVIDENCE",
          targetType: "requirement",
          tempKey: "req-2",
        }),
      );
    });

    it("rejects paraphrases, case changes, and punctuation removals", () => {
      expect(
        isExcerptGroundedInSource(
          "All customer accounts require Administrator and Viewer roles initially.",
          BASE_SOURCE_TEXT,
        ),
      ).toBe(false);

      expect(
        isExcerptGroundedInSource(
          "every client account needs admin and client viewer permissions from day one.",
          BASE_SOURCE_TEXT,
        ),
      ).toBe(false);

      expect(
        isExcerptGroundedInSource(
          "Data residency must remain in EU-West for compliance.",
          BASE_SOURCE_TEXT,
        ),
      ).toBe(false);
    });

    it("rejects evidence copied from an unrelated source document", () => {
      const unrelatedSource =
        "The mobile app needs push notifications and offline barcode scanning.";
      const analysis = cloneFixture();

      const result = validateAnalysisGrounding(analysis, unrelatedSource);
      expect(result.valid).toBe(false);
      expect(result.issues.map((i) => i.code)).toEqual([
        "UNGROUNDED_EVIDENCE_EXCERPT",
        "UNGROUNDED_EVIDENCE_EXCERPT",
      ]);
    });

    it("rejects a requirement with evidence from a different source", () => {
      const analysis = cloneFixture();
      const otherClientBrief =
        "Other project brief: Users may pay via Apple Pay and Stripe Checkout.";
      analysis.unclearRequirements[0]!.evidence = [
        {
          sourceType: "document",
          sourceLabel: "Other Client Brief",
          excerpt: "Users may pay via Apple Pay and Stripe Checkout.",
          locationHint: "Line 1",
          confidenceNote: null,
        },
      ];

      expect(
        isExcerptGroundedInSource(
          analysis.unclearRequirements[0]!.evidence[0]!.excerpt,
          otherClientBrief,
        ),
      ).toBe(true);

      const result = validateAnalysisGrounding(analysis, BASE_SOURCE_TEXT);
      expect(result.valid).toBe(false);
      expect(result.issues).toEqual([
        expect.objectContaining({
          code: "UNGROUNDED_EVIDENCE_EXCERPT",
          targetType: "requirement",
          tempKey: "req-2",
          evidenceIndex: 0,
          sourceLabel: "Other Client Brief",
        }),
      ]);
    });
  });

  describe("temporary reference integrity", () => {
    it("detects duplicate tempKey values across confirmed and unclear requirements", () => {
      const analysis = cloneFixture();
      analysis.unclearRequirements[0]!.tempKey = "req-1";

      const result = validateAnalysisGrounding(analysis, BASE_SOURCE_TEXT);
      expect(result.valid).toBe(false);
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          code: "DUPLICATE_REQUIREMENT_TEMP_KEY",
          targetType: "requirement",
          tempKey: "req-1",
        }),
      );
    });

    it("rejects duplicate clarification question tempKey values", () => {
      const analysis = cloneFixture();
      analysis.clarificationQuestions[1]!.tempKey = "clar-1";

      const result = validateAnalysisGrounding(analysis, BASE_SOURCE_TEXT);
      expect(result.valid).toBe(false);
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          code: "DUPLICATE_CLARIFICATION_TEMP_KEY",
          targetType: "clarification",
          tempKey: "clar-1",
        }),
      );
    });

    it("detects invalid relatedRequirementTempKeys on missing decisions", () => {
      const analysis = cloneFixture();
      analysis.missingDecisions[0]!.relatedRequirementTempKeys = ["req-999"];

      const result = validateAnalysisGrounding(analysis, BASE_SOURCE_TEXT);
      expect(result.valid).toBe(false);
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          code: "INVALID_RELATED_REQUIREMENT_REF",
          targetType: "missing_decision",
          tempKey: "gap-1",
          invalidReference: "req-999",
        }),
      );
    });

    it("detects invalid targetRequirementTempKey references on clarification questions", () => {
      const analysis = cloneFixture();
      analysis.clarificationQuestions[0]!.targetRequirementTempKey =
        "req-missing";

      const result = validateAnalysisGrounding(analysis, BASE_SOURCE_TEXT);
      expect(result.valid).toBe(false);
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          code: "INVALID_CLARIFICATION_REQUIREMENT_REF",
          targetType: "clarification",
          tempKey: "clar-1",
          invalidReference: "req-missing",
        }),
      );
    });

    it("detects invalid targetMissingDecisionTempKey references on clarification questions", () => {
      const analysis = cloneFixture();
      analysis.clarificationQuestions[1]!.targetMissingDecisionTempKey =
        "gap-unknown";

      const result = validateAnalysisGrounding(analysis, BASE_SOURCE_TEXT);
      expect(result.valid).toBe(false);
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          code: "INVALID_CLARIFICATION_MISSING_DECISION_REF",
          targetType: "clarification",
          tempKey: "clar-2",
          invalidReference: "gap-unknown",
        }),
      );
    });

    it("allows valid null references on clarification questions", () => {
      const analysis = cloneFixture();
      analysis.clarificationQuestions = [
        {
          tempKey: "clar-null-both",
          question: "What is the target launch quarter for Round 2?",
          context: "Needed to sequence implementation milestones.",
          recipientRole: "Product Sponsor",
          targetMissingDecisionTempKey: null,
          targetRequirementTempKey: null,
        },
      ];

      const result = validateAnalysisGrounding(analysis, BASE_SOURCE_TEXT);
      expect(result.valid).toBe(true);
    });

    it("accepts a clarification referencing both valid targets", () => {
      const analysis = cloneFixture();
      analysis.clarificationQuestions = [
        {
          tempKey: "clar-both-targets",
          question:
            "Is enterprise SSO required alongside Admin and Client Viewer permissions for launch?",
          context: "Links identity provider decision to role-based portal access.",
          recipientRole: "Client IT Security",
          targetMissingDecisionTempKey: "gap-1",
          targetRequirementTempKey: "req-1",
        },
      ];

      const result = validateAnalysisGrounding(analysis, BASE_SOURCE_TEXT);
      expect(result.valid).toBe(true);
      expect(result.issues).toEqual([]);
    });
  });

  describe("missing decisions & error distinction", () => {
    it("keeps missing decisions separate and rejects fabricated evidence on missing decisions", () => {
      const analysis = cloneFixture();
      expect(
        "evidence" in analysis.missingDecisions[0]!,
      ).toBe(false);

      const tampered = cloneFixture();
      (
        tampered.missingDecisions[0] as unknown as { evidence: unknown }
      ).evidence = [
        {
          sourceType: "note",
          sourceLabel: "Invented",
          excerpt: "Every client account needs Admin",
          locationHint: null,
          confidenceNote: null,
        },
      ];

      const result = validateAnalysisGrounding(tampered, BASE_SOURCE_TEXT);
      expect(result.valid).toBe(false);
      expect(result.issues).toContainEqual(
        expect.objectContaining({
          code: "FABRICATED_MISSING_DECISION_EVIDENCE",
          targetType: "missing_decision",
          tempKey: "gap-1",
        }),
      );

      // Explicit null evidence on missing decision (if supplied at runtime) remains permitted
      const withNullEvidence = cloneFixture();
      (
        withNullEvidence.missingDecisions[0] as unknown as { evidence: null }
      ).evidence = null;
      expect(
        validateAnalysisGrounding(withNullEvidence, BASE_SOURCE_TEXT).valid,
      ).toBe(true);
    });

    it("throws GeminiGroundingError distinct from config, upstream, timeout, and JSON/Zod errors", () => {
      const analysis = cloneFixture();
      analysis.unclearRequirements[0]!.evidence = [];

      let caught: unknown;
      try {
        assertAnalysisGrounded(analysis, BASE_SOURCE_TEXT);
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(GeminiError);
      expect(caught).toBeInstanceOf(GeminiGroundingError);
      expect(caught).not.toBeInstanceOf(GeminiConfigurationError);
      expect(caught).not.toBeInstanceOf(GeminiUpstreamError);
      expect(caught).not.toBeInstanceOf(GeminiTimeoutError);
      expect(caught).not.toBeInstanceOf(GeminiInvalidOutputError);

      const err = caught as GeminiGroundingError;
      expect(err.code).toBe("GEMINI_GROUNDING_ERROR");
      expect(err.issues).toHaveLength(1);
      expect(err.issues[0]?.tempKey).toBe("req-2");
    });
  });
});
