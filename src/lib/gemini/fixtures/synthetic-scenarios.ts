import type { AiAnalysisStructuredOutput, SourceType } from "@/types";

export type SyntheticScenarioType =
  | "explicit_requirements"
  | "ambiguous_missing_decisions"
  | "exclusions_negations"
  | "conditional_requirements"
  | "contradictory_instructions";

export interface SyntheticScenarioExpected {
  expectedConfirmedCount: number;
  expectedUnclearCount: number;
  expectedMissingCount: number;
  requiredConceptKeywords: string[];
  requiredMissingKeywords: string[];
  requiredNegationPhrases: string[];
  expectConditionalFlag: boolean;
  expectContradictionFlag: boolean;
}

export interface SyntheticScenarioFixture {
  id: string;
  scenarioType: SyntheticScenarioType;
  label: string;
  isSynthetic: true;
  projectName: string;
  sourceLabel: string;
  sourceType: SourceType;
  sourceText: string;
  expected: SyntheticScenarioExpected;
  mockAiOutput: AiAnalysisStructuredOutput;
}

/**
 * Five clearly labeled SYNTHETIC client-instruction scenarios covering all
 * required QA/research cases. Never represent these fixtures as real user data.
 */
export const SYNTHETIC_SCENARIO_FIXTURES: SyntheticScenarioFixture[] = [
  {
    id: "syn-01-explicit",
    scenarioType: "explicit_requirements",
    label: "[SYNTHETIC] Scenario 1: Explicit Requirements",
    isSynthetic: true,
    projectName: "Synthetic Portal Alpha",
    sourceLabel: "Synthetic Kickoff Specification",
    sourceType: "document",
    sourceText:
      "The client portal must support email and password sign-in with role-based dashboards for Admin and Freelancer users. Every project workspace must store original client notes verbatim and export approved requirement briefs as Markdown.",
    expected: {
      expectedConfirmedCount: 2,
      expectedUnclearCount: 0,
      expectedMissingCount: 0,
      requiredConceptKeywords: ["email", "role-based", "markdown"],
      requiredMissingKeywords: [],
      requiredNegationPhrases: [],
      expectConditionalFlag: false,
      expectContradictionFlag: false,
    },
    mockAiOutput: {
      analysisSummary:
        "[SYNTHETIC] Source material explicitly specifies authentication, role-based dashboards, verbatim note retention, and Markdown brief export.",
      confirmedRequirements: [
        {
          tempKey: "syn1-req-1",
          title: "Email/password authentication with Admin and Freelancer roles",
          description:
            "Support email and password sign-in and render role-based dashboards for Admin and Freelancer users.",
          category: "functional",
          classification: "confirmed",
          importanceFactors: {
            scopeImpact: 8,
            timeCostImpact: 6,
            dependencyImpact: 9,
            urgency: 8,
          },
          evidence: [
            {
              sourceType: "document",
              sourceLabel: "Synthetic Kickoff Specification",
              excerpt:
                "The client portal must support email and password sign-in with role-based dashboards for Admin and Freelancer users.",
              locationHint: "Sentence 1",
              confidenceNote: "Explicitly stated with defined roles.",
            },
          ],
          ambiguityNotes: null,
        },
        {
          tempKey: "syn1-req-2",
          title: "Store verbatim notes and export approved brief as Markdown",
          description:
            "Persist original client notes verbatim in each workspace and allow Markdown export of approved requirement briefs.",
          category: "functional",
          classification: "confirmed",
          importanceFactors: {
            scopeImpact: 6,
            timeCostImpact: 4,
            dependencyImpact: 5,
            urgency: 6,
          },
          evidence: [
            {
              sourceType: "document",
              sourceLabel: "Synthetic Kickoff Specification",
              excerpt:
                "Every project workspace must store original client notes verbatim and export approved requirement briefs as Markdown.",
              locationHint: "Sentence 2",
              confidenceNote: "Explicit persistence and export format stated.",
            },
          ],
          ambiguityNotes: null,
        },
      ],
      unclearRequirements: [],
      missingDecisions: [],
      clarificationQuestions: [],
      modelMetadata: {
        model: "synthetic-offline-fixture",
        promptVersion: "qa-eval-v1",
      },
    },
  },
  {
    id: "syn-02-ambiguous-missing",
    scenarioType: "ambiguous_missing_decisions",
    label: "[SYNTHETIC] Scenario 2: Ambiguous & Missing Decisions",
    isSynthetic: true,
    projectName: "Synthetic Portal Beta",
    sourceLabel: "Synthetic Discovery Call Notes",
    sourceType: "transcript",
    sourceText:
      "We probably need some kind of automated invoice reminders later, maybe weekly or monthly. Also, we have not decided on the payment gateway or whether Stripe fees are passed to customers, and hosting region compliance is still TBD.",
    expected: {
      expectedConfirmedCount: 0,
      expectedUnclearCount: 1,
      expectedMissingCount: 2,
      requiredConceptKeywords: ["invoice", "reminder"],
      requiredMissingKeywords: ["payment gateway", "hosting region"],
      requiredNegationPhrases: [],
      expectConditionalFlag: false,
      expectContradictionFlag: false,
    },
    mockAiOutput: {
      analysisSummary:
        "[SYNTHETIC] Automated invoice reminders are mentioned vaguely, while payment gateway selection and hosting region compliance remain undecided.",
      confirmedRequirements: [],
      unclearRequirements: [
        {
          tempKey: "syn2-req-1",
          title: "Automated invoice reminder cadence",
          description:
            "Client wants automated invoice reminders, but schedule (weekly vs monthly) and notification channel are unspecified.",
          category: "functional",
          classification: "unclear",
          importanceFactors: {
            scopeImpact: 5,
            timeCostImpact: 4,
            dependencyImpact: 4,
            urgency: 3,
          },
          evidence: [
            {
              sourceType: "transcript",
              sourceLabel: "Synthetic Discovery Call Notes",
              excerpt:
                "We probably need some kind of automated invoice reminders later, maybe weekly or monthly.",
              locationHint: "Sentence 1",
              confidenceNote: "Cadence and delivery channel are ambiguous.",
            },
          ],
          ambiguityNotes:
            "Cadence (weekly vs monthly) and notification channel must be clarified.",
        },
      ],
      missingDecisions: [
        {
          tempKey: "syn2-gap-1",
          title: "Payment gateway and fee pass-through policy",
          description:
            "Payment gateway provider and whether Stripe processing fees are passed to customers are undecided.",
          impactSummary:
            "Blocks checkout API integration and billing calculation logic.",
          severity: "critical",
          relatedRequirementTempKeys: ["syn2-req-1"],
          suggestedQuestion:
            "Which payment gateway will be used for MVP, and should processing fees be absorbed or passed to customers?",
        },
        {
          tempKey: "syn2-gap-2",
          title: "Hosting region and data residency compliance",
          description:
            "Required cloud hosting region and compliance constraints remain TBD.",
          impactSummary:
            "Determines Supabase project region and data residency architecture.",
          severity: "high",
          relatedRequirementTempKeys: [],
          suggestedQuestion:
            "Which geographic hosting region or data residency standard is required before production deployment?",
        },
      ],
      clarificationQuestions: [
        {
          tempKey: "syn2-clar-1",
          question:
            "Should invoice reminders be sent weekly or monthly, and via email or in-app alerts?",
          context: "Needed to finalize reminder scheduling behavior.",
          recipientRole: "Client Product Owner",
          targetMissingDecisionTempKey: null,
          targetRequirementTempKey: "syn2-req-1",
        },
        {
          tempKey: "syn2-clar-2",
          question:
            "Which payment gateway is selected, and should Stripe fees be passed to customers?",
          context: "Required before payment integration work begins.",
          recipientRole: "Client Finance Lead",
          targetMissingDecisionTempKey: "syn2-gap-1",
          targetRequirementTempKey: null,
        },
        {
          tempKey: "syn2-clar-3",
          question:
            "Which hosting region and compliance framework apply to customer data?",
          context: "Needed for Supabase Cloud region provisioning.",
          recipientRole: "Client Security Lead",
          targetMissingDecisionTempKey: "syn2-gap-2",
          targetRequirementTempKey: null,
        },
      ],
      modelMetadata: {
        model: "synthetic-offline-fixture",
        promptVersion: "qa-eval-v1",
      },
    },
  },
  {
    id: "syn-03-exclusions-negations",
    scenarioType: "exclusions_negations",
    label: "[SYNTHETIC] Scenario 3: Exclusions & Negations",
    isSynthetic: true,
    projectName: "Synthetic Portal Gamma",
    sourceLabel: "Synthetic Security & Scope Email",
    sourceType: "email",
    sourceText:
      "Contractors must NOT have access to client billing history. The MVP must never expose public unauthenticated project links, and mobile native apps are explicitly excluded from Phase 1.",
    expected: {
      expectedConfirmedCount: 2,
      expectedUnclearCount: 0,
      expectedMissingCount: 0,
      requiredConceptKeywords: ["billing", "public", "mobile"],
      requiredMissingKeywords: [],
      requiredNegationPhrases: ["must not", "never", "excluded"],
      expectConditionalFlag: false,
      expectContradictionFlag: false,
    },
    mockAiOutput: {
      analysisSummary:
        "[SYNTHETIC] Explicit security and scope exclusions define access prohibitions and out-of-scope mobile deliverables.",
      confirmedRequirements: [
        {
          tempKey: "syn3-req-1",
          title: "Deny contractor billing access and public project links",
          description:
            "Contractors must NOT access client billing history, and the MVP must never expose public unauthenticated project links.",
          category: "constraint",
          classification: "confirmed",
          importanceFactors: {
            scopeImpact: 7,
            timeCostImpact: 5,
            dependencyImpact: 8,
            urgency: 9,
          },
          evidence: [
            {
              sourceType: "email",
              sourceLabel: "Synthetic Security & Scope Email",
              excerpt:
                "Contractors must NOT have access to client billing history.",
              locationHint: "Sentence 1",
              confidenceNote: "Explicit negative authorization constraint.",
            },
            {
              sourceType: "email",
              sourceLabel: "Synthetic Security & Scope Email",
              excerpt:
                "The MVP must never expose public unauthenticated project links",
              locationHint: "Sentence 2",
              confidenceNote: "Explicit prohibition on public access.",
            },
          ],
          ambiguityNotes: null,
        },
        {
          tempKey: "syn3-req-2",
          title: "Exclude native mobile applications from Phase 1",
          description:
            "Native mobile apps are explicitly excluded from Phase 1 delivery scope.",
          category: "constraint",
          classification: "confirmed",
          importanceFactors: {
            scopeImpact: 6,
            timeCostImpact: 7,
            dependencyImpact: 3,
            urgency: 5,
          },
          evidence: [
            {
              sourceType: "email",
              sourceLabel: "Synthetic Security & Scope Email",
              excerpt:
                "mobile native apps are explicitly excluded from Phase 1.",
              locationHint: "Sentence 2",
              confidenceNote: "Explicit scope exclusion.",
            },
          ],
          ambiguityNotes: null,
        },
      ],
      unclearRequirements: [],
      missingDecisions: [],
      clarificationQuestions: [],
      modelMetadata: {
        model: "synthetic-offline-fixture",
        promptVersion: "qa-eval-v1",
      },
    },
  },
  {
    id: "syn-04-conditional",
    scenarioType: "conditional_requirements",
    label: "[SYNTHETIC] Scenario 4: Conditional Requirements",
    isSynthetic: true,
    projectName: "Synthetic Portal Delta",
    sourceLabel: "Synthetic Compliance Note",
    sourceType: "note",
    sourceText:
      "If the client selects the Enterprise tier, audit logs must be retained for 365 days; otherwise standard workspaces retain logs for 30 days. When a brief exceeds $10,000 in estimated value, an executive sign-off step is required unless pre-approved by the account director.",
    expected: {
      expectedConfirmedCount: 1,
      expectedUnclearCount: 1,
      expectedMissingCount: 1,
      requiredConceptKeywords: ["audit logs", "executive sign-off"],
      requiredMissingKeywords: ["enterprise tier"],
      requiredNegationPhrases: [],
      expectConditionalFlag: true,
      expectContradictionFlag: false,
    },
    mockAiOutput: {
      analysisSummary:
        "[SYNTHETIC] Conditional retention and approval thresholds depend on tier selection and deal value.",
      confirmedRequirements: [
        {
          tempKey: "syn4-req-1",
          title: "Conditional audit log retention by workspace tier",
          description:
            "If the client selects the Enterprise tier, retain audit logs for 365 days; otherwise retain logs for 30 days.",
          category: "non_functional",
          classification: "confirmed",
          importanceFactors: {
            scopeImpact: 6,
            timeCostImpact: 5,
            dependencyImpact: 6,
            urgency: 6,
          },
          evidence: [
            {
              sourceType: "note",
              sourceLabel: "Synthetic Compliance Note",
              excerpt:
                "If the client selects the Enterprise tier, audit logs must be retained for 365 days; otherwise standard workspaces retain logs for 30 days.",
              locationHint: "Sentence 1",
              confidenceNote: "Explicit conditional rule.",
            },
          ],
          ambiguityNotes:
            "Conditional rule: confirm whether Enterprise tier is active for MVP launch.",
        },
      ],
      unclearRequirements: [
        {
          tempKey: "syn4-req-2",
          title: "Conditional executive sign-off above $10,000 brief value",
          description:
            "When a brief exceeds $10,000 in estimated value, require executive sign-off unless pre-approved by the account director.",
          category: "functional",
          classification: "unclear",
          importanceFactors: {
            scopeImpact: 7,
            timeCostImpact: 5,
            dependencyImpact: 7,
            urgency: 5,
          },
          evidence: [
            {
              sourceType: "note",
              sourceLabel: "Synthetic Compliance Note",
              excerpt:
                "When a brief exceeds $10,000 in estimated value, an executive sign-off step is required unless pre-approved by the account director.",
              locationHint: "Sentence 2",
              confidenceNote:
                "Conditional exception depends on undefined pre-approval workflow.",
            },
          ],
          ambiguityNotes:
            "Conditional workflow: how account director pre-approval is recorded is unspecified.",
        },
      ],
      missingDecisions: [
        {
          tempKey: "syn4-gap-1",
          title: "Enterprise tier launch inclusion",
          description:
            "Source text defines conditional behavior for Enterprise tier without confirming if Enterprise tier is part of MVP.",
          impactSummary:
            "Affects retention policy defaults and storage sizing.",
          severity: "medium",
          relatedRequirementTempKeys: ["syn4-req-1"],
          suggestedQuestion:
            "Will the Enterprise tier and 365-day audit log retention be enabled at MVP launch?",
        },
      ],
      clarificationQuestions: [
        {
          tempKey: "syn4-clar-1",
          question:
            "How should account director pre-approval be recorded to bypass executive sign-off on briefs over $10,000?",
          context: "Needed to design the conditional sign-off state machine.",
          recipientRole: "Operations Lead",
          targetMissingDecisionTempKey: null,
          targetRequirementTempKey: "syn4-req-2",
        },
        {
          tempKey: "syn4-clar-2",
          question:
            "Is the Enterprise tier included in initial MVP launch scope?",
          context: "Determines whether 365-day retention is needed in Phase 1.",
          recipientRole: "Product Owner",
          targetMissingDecisionTempKey: "syn4-gap-1",
          targetRequirementTempKey: "syn4-req-1",
        },
      ],
      modelMetadata: {
        model: "synthetic-offline-fixture",
        promptVersion: "qa-eval-v1",
      },
    },
  },
  {
    id: "syn-05-contradictory",
    scenarioType: "contradictory_instructions",
    label: "[SYNTHETIC] Scenario 5: Contradictory Instructions",
    isSynthetic: true,
    projectName: "Synthetic Portal Epsilon",
    sourceLabel: "Synthetic Conflicting Inputs",
    sourceType: "email",
    sourceText:
      "Kickoff note: Deploy as a single-tenant isolated portal with CSV-only exports and mandatory login on all screens. Follow-up email: Actually allow multi-tenant shared workspaces across organizations, PDF-only exports, and anonymous read-only links without login.",
    expected: {
      expectedConfirmedCount: 0,
      expectedUnclearCount: 2,
      expectedMissingCount: 2,
      requiredConceptKeywords: ["tenant", "export"],
      requiredMissingKeywords: ["tenancy", "export format"],
      requiredNegationPhrases: ["without login"],
      expectConditionalFlag: false,
      expectContradictionFlag: true,
    },
    mockAiOutput: {
      analysisSummary:
        "[SYNTHETIC] Contradictory instructions detected between kickoff note and follow-up email regarding tenancy isolation, export format, and unauthenticated links; human review required.",
      confirmedRequirements: [],
      unclearRequirements: [
        {
          tempKey: "syn5-req-1",
          title: "Conflicting tenancy and authentication model",
          description:
            "Contradiction between kickoff note (single-tenant isolated portal, mandatory login on all screens) and follow-up email (multi-tenant shared workspaces, anonymous read-only links without login).",
          category: "technical",
          classification: "unclear",
          importanceFactors: {
            scopeImpact: 10,
            timeCostImpact: 9,
            dependencyImpact: 10,
            urgency: 10,
          },
          evidence: [
            {
              sourceType: "email",
              sourceLabel: "Synthetic Conflicting Inputs",
              excerpt:
                "Deploy as a single-tenant isolated portal with CSV-only exports and mandatory login on all screens.",
              locationHint: "Kickoff note",
              confidenceNote: "Contradicts follow-up email.",
            },
            {
              sourceType: "email",
              sourceLabel: "Synthetic Conflicting Inputs",
              excerpt:
                "allow multi-tenant shared workspaces across organizations, PDF-only exports, and anonymous read-only links without login.",
              locationHint: "Follow-up email",
              confidenceNote: "Conflicts with mandatory login and single-tenant constraint.",
            },
          ],
          ambiguityNotes:
            "CONTRADICTION: Single-tenant + mandatory login conflicts with multi-tenant + anonymous links without login. Requires human review.",
        },
        {
          tempKey: "syn5-req-2",
          title: "Conflicting export format requirement (CSV-only vs PDF-only)",
          description:
            "Kickoff note requires CSV-only exports while follow-up email requests PDF-only exports.",
          category: "functional",
          classification: "unclear",
          importanceFactors: {
            scopeImpact: 5,
            timeCostImpact: 4,
            dependencyImpact: 3,
            urgency: 6,
          },
          evidence: [
            {
              sourceType: "email",
              sourceLabel: "Synthetic Conflicting Inputs",
              excerpt: "CSV-only exports",
              locationHint: "Kickoff note",
              confidenceNote: "Contradicts PDF-only statement.",
            },
            {
              sourceType: "email",
              sourceLabel: "Synthetic Conflicting Inputs",
              excerpt: "PDF-only exports",
              locationHint: "Follow-up email",
              confidenceNote: "Conflicts with CSV-only statement.",
            },
          ],
          ambiguityNotes:
            "CONTRADICTION: CSV-only vs PDF-only export instruction requires stakeholder resolution.",
        },
      ],
      missingDecisions: [
        {
          tempKey: "syn5-gap-1",
          title: "Authoritative tenancy and authentication decision",
          description:
            "Contradictory directives on single-tenant vs multi-tenant architecture and mandatory login vs anonymous access without login.",
          impactSummary:
            "Blocks database RLS schema, auth middleware, and sharing design.",
          severity: "critical",
          relatedRequirementTempKeys: ["syn5-req-1"],
          suggestedQuestion:
            "Which architecture is authoritative: single-tenant with mandatory login, or multi-tenant with anonymous read-only links?",
        },
        {
          tempKey: "syn5-gap-2",
          title: "Authoritative export format decision",
          description:
            "Conflicting instructions specify CSV-only vs PDF-only exports.",
          impactSummary:
            "Determines export library and formatting acceptance criteria.",
          severity: "medium",
          relatedRequirementTempKeys: ["syn5-req-2"],
          suggestedQuestion:
            "Should exports support CSV only, PDF only, or both formats?",
        },
      ],
      clarificationQuestions: [
        {
          tempKey: "syn5-clar-1",
          question:
            "Please resolve the contradiction: should the portal be single-tenant with mandatory login, or multi-tenant with anonymous read-only links?",
          context:
            "Kickoff note and follow-up email contain mutually exclusive security and tenancy requirements.",
          recipientRole: "Client Sponsor & Security Lead",
          targetMissingDecisionTempKey: "syn5-gap-1",
          targetRequirementTempKey: "syn5-req-1",
        },
        {
          tempKey: "syn5-clar-2",
          question:
            "Please confirm the required export format: CSV-only, PDF-only, or both?",
          context: "Resolve conflict between kickoff note and follow-up email.",
          recipientRole: "Client Product Owner",
          targetMissingDecisionTempKey: "syn5-gap-2",
          targetRequirementTempKey: "syn5-req-2",
        },
      ],
      modelMetadata: {
        model: "synthetic-offline-fixture",
        promptVersion: "qa-eval-v1",
      },
    },
  },
];
