# BriefReady — Milestone 6B Classification Consistency Root Cause Analysis

## 1. Incident Overview

In the Milestone 6B Prompt `v3` live evaluation ([milestone-6b-v3-live-reevaluation.md](./milestone-6b-v3-live-reevaluation.md)), 11 of 12 acceptance criteria passed, while Criterion #1 failed:

- **Failing requirement:** `brief-b-college` `req-4` (*"Attendance Reports Generation and Export"*)
- **Source excerpt:** `"4. Attendance Reports: Faculty and department coordinators must be able to view and export attendance percentage reports filtered by course section, date range, or student."`
- **Observed Stage B contradiction (`stageBRawOutput`):**
  - `stageBRawOutput.analysisSummary` explicitly stated:
    > `"Core functionalities such as role-based permissions, student record management, daily attendance entry, and filtered attendance reports are fully specified and classified as confirmed. Attendance corrections and low-standing student alerts contain open operational policy decisions and export/notification format ambiguities, so they are classified as unclear with missing decisions and clarification questions generated."`
  - Yet `req-4` inside `confirmedRequirements` had `classification: "confirmed"`, `ambiguityNotes: null`, and `factorRationales.timeCostImpact: "Requires filtering queries, UI views, and standard export generation capabilities."`.

## 2. Traced Architectural & Prompt Root Causes

Inspecting [classify-requirements.ts](../../src/prompts/classify-requirements.ts), [analyze-requirements.ts](../../src/lib/ai/analyze-requirements.ts), [ai-analysis.ts](../../src/lib/validation/ai-analysis.ts), [milestone-6a-extractions.json](../../tests/fixtures/ai-evaluation/milestone-6a-extractions.json), and the `v3` run artifact reveals four compounding causes:

1. **JSON Schema Generation Order & Absence of Requirement-Linked Unresolved Detail Auditing:**
   - Stage B previously reused `AI_ANALYSIS_STRUCTURED_OUTPUT_JSON_SCHEMA`, which places `analysisSummary` **first**, followed immediately by split `confirmedRequirements` / `unclearRequirements` buckets.
   - Because structured JSON tokens are generated sequentially left-to-right, the model emitted a high-level `analysisSummary` *before* systematically auditing each requirement candidate, and the schema had no dedicated per-requirement structured audit field recording unresolved implementation details keyed by `requirementTempKey`.
2. **Assumed Convention Rationalization vs Explicit Missing Qualifiers:**
   - Prompt `v3` caught `"standard statuses"` in `Brief C req-5` because the source sentence itself contained the vague qualifier `"standard"`.
   - In `Brief B req-4`, the client wrote `"export attendance percentage reports"` without mentioning any format (`CSV`, `PDF`, `Excel`, etc.). The model papered over that omitted client specification in `factorRationales.timeCostImpact` using its own default assumption (`"standard export generation capabilities"`) while classifying `req-4` as `confirmed`.
   - Prompt `v3` lacked an explicit ban against relying on industry conventions or assumed defaults inside classification judgments and `factorRationales`, and lacked clear precedence rules requiring `analysisSummary` to agree with individual requirement classifications (and forbidding attaching an ambiguity from one item onto unrelated items).
3. **Permissive Stage B Schema Contract for Contradictory Item State:**
   - `aiConfirmedRequirementSchema` only requires `classification: "confirmed"` and non-empty `evidence`; it does not reject or prevent a confirmed requirement from carrying non-empty `ambiguityNotes`, nor was there a Stage B schema representation linking unresolved implementation details to exact requirement `tempKey`s.
4. **No Deterministic Stage B Normalization or Summary Reconciliation in `analyzeRequirements()`:**
   - `analyzeRequirements()` forwarded `stageBOutput.confirmedRequirements` and `stageBOutput.unclearRequirements` directly to Stage C and Stage D without checking whether structured Stage B signals (such as non-empty `ambiguityNotes` or requirement-linked unresolved implementation details on a `confirmed` candidate) contradicted the `"confirmed"` bucket, and without reconciling stale `analysisSummary` prose when normalized counts changed.

## 3. Planned Correction (Without Pipeline Redesign)

1. **Strict Stage B Schema (`AI_CLASSIFICATION_STAGE_JSON_SCHEMA` & `aiClassificationStageOutputSchema`) inside `src/lib/ai/`:**
   - Add a strict `unresolvedImplementationDetails` array (`requirementTempKey`, `unresolvedDetail`, `whyMaterial`, `additionalProperties: false`) ordered **first** via `propertyOrdering`, with `analysisSummary` ordered **last**.
   - Validate all `requirementTempKey` references deterministically (rejecting missing/unknown keys via `GeminiGroundingError` with `INVALID_UNRESOLVED_DETAIL_REQUIREMENT_REF`).
   - Preserve backend-owned `src/types/ai.ts`, `src/lib/validation/ai-analysis.ts`, `src/app/api/`, and `src/services/` untouched.
2. **Generalizable Classification Consistency Rules (`classify-requirements-v4`):**
   - Require auditing unresolved implementation details per `requirementTempKey` before bucket assignment and synthesizing `analysisSummary` last to match final item buckets without contradiction.
   - Explicitly forbid treating industry conventions or assumed defaults (`"standard export"`, `"typical workflow"`, `"common formats"`) as client specifications while keeping genuinely specified requirements `confirmed`.
3. **Deterministic Consistency Normalization & Summary Reconciliation (`src/lib/ai/classification-consistency.ts`):**
   - Run deterministically immediately after Stage B and before Stage C:
     - Downgrade any `confirmed` requirement that has either linked `unresolvedImplementationDetails` or non-empty `ambiguityNotes` to `unclear` with merged `ambiguityNotes`.
     - Never infer downgrades from unrelated free-text prose in `analysisSummary` and never alter evidence excerpts, source attribution, factor scores, or pending developer approval.
     - Pass normalized `[unclear]` items into Stage C so no duplicate model calls are needed, and deterministically reconcile `analysisSummary` whenever normalization downgraded requirements.
