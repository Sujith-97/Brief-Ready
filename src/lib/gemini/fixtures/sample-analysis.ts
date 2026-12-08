import type { AiAnalysisStructuredOutput } from "@/types";

/**
 * Synthetic structured AI analysis fixture for unit/integration tests and schema verification.
 * Demonstrates:
 * - Confirmed vs unclear requirements (neither is developer-approved yet)
 * - Missing decisions modeled separately (never as fabricated requirements)
 * - Source evidence excerpts
 * - Clarification questions targeting missing decisions / unclear items
 * - Four importance factors only (weighted score is computed by src/lib/scoring/importance.ts)
 */
export const SAMPLE_AI_ANALYSIS_FIXTURE: AiAnalysisStructuredOutput = {
  analysisSummary:
    "Initial discovery notes define a customer portal MVP with role-based access and invoice export, while leaving SSO provider details and data retention duration undecided.",
  confirmedRequirements: [
    {
      tempKey: "req-1",
      title: "Support email/password and role-based portal access",
      description:
        "Portal users must authenticate securely and see views scoped to Admin or Client Viewer roles.",
      category: "functional",
      classification: "confirmed",
      importanceFactors: {
        scopeImpact: 80,
        timeCostImpact: 60,
        dependencyImpact: 90,
        urgency: 80,
      },
      factorRationales: {
        scopeImpact: "Shapes navigation, data queries, and authorization guards.",
        dependencyImpact: "Blocks downstream portal feature implementation.",
      },
      evidence: [
        {
          sourceType: "transcript",
          sourceLabel: "Kickoff Discovery Call",
          excerpt:
            "Every client account needs Admin and Client Viewer permissions from day one.",
          locationHint: "Paragraph 2",
          confidenceNote: "Explicitly confirmed by product lead.",
        },
      ],
      ambiguityNotes: null,
    },
  ],
  unclearRequirements: [
    {
      tempKey: "req-2",
      title: "Export monthly billing summaries",
      description:
        "Client requested downloadable monthly billing summaries, but file format (CSV vs PDF) and timezone cutoff remain unspecified.",
      category: "functional",
      classification: "unclear",
      importanceFactors: {
        scopeImpact: 50,
        timeCostImpact: 40,
        dependencyImpact: 30,
        urgency: 50,
      },
      evidence: [
        {
          sourceType: "email",
          sourceLabel: "Client Follow-up Email",
          excerpt:
            "Finance will also want some kind of monthly export of invoices.",
          locationHint: "Line 7",
          confidenceNote: "Format and schedule are ambiguous.",
        },
      ],
      ambiguityNotes: "File format, columns, and UTC vs local cutoff unclear.",
    },
  ],
  missingDecisions: [
    {
      tempKey: "gap-1",
      title: "Enterprise SSO identity provider selection",
      description:
        "Notes mention future SSO support, but no decision has been made on SAML/OIDC provider or whether it is in Round 1 scope.",
      impactSummary:
        "Directly changes authentication architecture and milestone timeline.",
      severity: "high",
      relatedRequirementTempKeys: ["req-1"],
      suggestedQuestion:
        "Is enterprise SSO required for the initial launch, and if so, which identity provider protocol (SAML 2.0 or OIDC) must be supported?",
    },
  ],
  clarificationQuestions: [
    {
      tempKey: "clar-1",
      question:
        "Should monthly billing exports be delivered as CSV, PDF, or both, and which timezone defines month boundaries?",
      context:
        "Required to finalize acceptance criteria and export library choices for billing summaries.",
      recipientRole: "Client Finance Lead",
      targetMissingDecisionTempKey: null,
      targetRequirementTempKey: "req-2",
    },
    {
      tempKey: "clar-2",
      question:
        "Is enterprise SSO required for MVP launch, and which identity provider protocol will your organization use?",
      context:
        "Impacts auth setup and security sign-off.",
      recipientRole: "Client IT Security",
      targetMissingDecisionTempKey: "gap-1",
      targetRequirementTempKey: "req-1",
    },
  ],
  modelMetadata: {
    model: "gemini-2.5-flash",
    promptVersion: "starter-v1",
  },
};
