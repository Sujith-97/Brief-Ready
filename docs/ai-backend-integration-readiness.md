# BriefReady AI/ML Module — Backend Integration Readiness Guide

**Branch:** `sujith/ai-requirement-intelligence`  
**Status Summary:** AI Module (Milestones 1–6D.3) **Implemented & Evaluated** | Database Schema & Hardening (`000001`–`000009`) **Implemented, Deployed & Live-Verified on Dev** | Shared Contracts/Types/Validation **Implemented** | Phase 4 Backend (`P4.1`–`P4.5`: Auth/Errors, Projects/Sources, Analysis Lifecycle, AI Orchestration, Atomic Persistence & `D01` Replay Hydration) **Implemented & Verified** (`P4.6`–`P4.10` Domain Routes Pending)

> **Current Scope Statement:** Milestones `P4.1`–`P4.5` are complete: authenticated project/source management (`/api/projects*`) and end-to-end AI analysis orchestration + atomic persistence + completed replay hydration (`/api/analysis`, `src/services/analysis-orchestration.service.ts`, `src/services/analysis-persistence.ts`, `src/services/ai/*`) run strictly through user-JWT SSR Supabase clients and deployed transactional RPCs without `service_role`. Domain review/delivery endpoints (`/api/requirements`, `/api/clarifications`, `/api/brief`, `/api/tasks`, `/api/readiness`) still throw `501 NOT_IMPLEMENTED` pending `P4.6`–`P4.10`.

---

## 1. Implementation, Deployment & Testing Matrix

| Layer / Component | Implementation State | Supabase Cloud / Live Verification | Pending Phase 4 Work |
| :--- | :--- | :--- | :--- |
| **AI Extraction, Classification, Missing Info & Orchestration** (`src/lib/ai/`, `src/lib/gemini/`, `src/prompts/`, `src/lib/scoring/importance.ts`, `src/services/ai/*`) | **Implemented & Integrated (`P4.4`)** (`extract-requirements-v5`, `classify-requirements-v8`, `analyze-missing-info-v7`, `GeminiExtractionService`, `GeminiClassificationService`, `GeminiMissingInfoService`) | **Verified Mocked + Live:** Milestone 6D.3 (`3/3` briefs) plus live `P4.4+P4.5` end-to-end test against `ubgompdlvsubvhatafao` + Gemini (`gemini-3.5-flash-lite`) | Completed for `POST /api/analysis`; preserves strict grounding, deterministic scoring, and Stage A candidate disambiguation |
| **Shared Contracts, Domain Guards, Validation & API Error Handling** (`src/types/`, `src/lib/validation/`, `src/lib/domain-guards.ts`, `src/lib/api/`) | **Implemented (`P4.1`)** (`Database` types for 13 tables & 15+ RPCs, multi-source Zod schemas, PostgREST error mapper, `sanitizeErrorMessage` redacting `rawText`/`sourceText`/`claimToken`, `D01` hydrated response types) | **Unit-tested** in Vitest (`contracts`, `backend-foundation`, `source-normalization`, `importance`, `ai-*`, `analysis-*`) | Used actively by `/api/projects*` and `/api/analysis`; remaining routes reuse shared mappers in `P4.6`–`P4.10` |
| **PostgreSQL Migrations (`000001`–`000009`)** (`supabase/migrations/`) | **Implemented** (`20261205000001` + `20261207000001`–`000009`) and verified by static SQL audit tests | **Deployed & Live-Tested** on `Brief Ready Development` (`ubgompdlvsubvhatafao`): `34/34` baseline security tests + `000009` source RPC checks + `P4.4+P4.5` live flow | Zero pending migrations (`000010` explicitly excluded); retain the `29` Phase 3.3.3 synthetic records cleanly |
| **Backend Services & Next.js API Routes** (`src/services/*`, `src/app/api/*`) | **`P4.2`–`P4.5` Complete:** `projects*` and `analysis` routes + orchestration/persistence implemented via user-JWT RLS/RPCs; `requirements`, `clarifications`, `brief`, `tasks`, `readiness` await `P4.6`–`P4.10` | **Mocked + Live Verified:** Mocked unit/route suite passes (`180+` tests) + live `P4.4+P4.5` verification on `ubgompdlvsubvhatafao` | Implement `P4.6`–`P4.10` services/routes and full E2E suite in `P4.11` |

---

## 2. Current AI Orchestration Entrypoint & Pipeline Architecture

The primary AI orchestration entrypoint is [`analyzeRequirements`](../src/lib/ai/analyze-requirements.ts#L589-L791) in [`src/lib/ai/analyze-requirements.ts`](../src/lib/ai/analyze-requirements.ts). It and all modules under `src/lib/gemini/` enforce `import "server-only"`.

### Exported Interface & Helper Modules

```ts
import {
  analyzeRequirements,
  AI_ANALYSIS_STRUCTURED_OUTPUT_JSON_SCHEMA,
  type AnalysisSourceInput,
  type AnalyzeRequirementsDependencies,
  type AnalyzeRequirementsInput,
  type AnalyzedRequirementDraft,
  type AnalyzeRequirementsResult,
} from "@/lib/ai/analyze-requirements";

export async function analyzeRequirements(
  input: AnalyzeRequirementsInput,
  dependencies: AnalyzeRequirementsDependencies = {},
): Promise<AnalyzeRequirementsResult>
```

- **Supporting AI modules added in Milestones 6A–6D.3:**
  - [`src/lib/ai/classification-consistency.ts`](../src/lib/ai/classification-consistency.ts): Strict `.strict()` Stage B classification schema validation/normalization (`validateAndNormalizeStageBClassification`), Stage C unresolved-blocker reconciliation (`reconcileStageCConflictsWithConfirmedRequirements`), and summary reconciliation (`resolveFinalAnalysisSummary`).
  - [`src/lib/ai/missing-decisions.ts`](../src/lib/ai/missing-decisions.ts): Deterministic semantic concept extraction and deduplication (`deduplicateMissingDecisions`) preserving linked clarification question mappings.
- **Current prompt versions (verified in `src/prompts/`):**
  - Extraction: `EXTRACTION_PROMPT_VERSION = "extract-requirements-v5"` ([`src/prompts/extract-requirements.ts`](../src/prompts/extract-requirements.ts))
  - Classification & factor rubric: `CLASSIFICATION_PROMPT_VERSION = "classify-requirements-v8"` ([`src/prompts/classify-requirements.ts`](../src/prompts/classify-requirements.ts))
  - Missing information & clarifications: `MISSING_INFO_PROMPT_VERSION = "analyze-missing-info-v7"` ([`src/prompts/analyze-missing-info.ts`](../src/prompts/analyze-missing-info.ts))
  - Combined `structuredOutput.modelMetadata.promptVersion`: `"extract-requirements-v5+classify-requirements-v8+analyze-missing-info-v7"`
- **Model resolution:** `dependencies.model` overrides the Gemini model; otherwise `analyzeRequirements()` resolves `stageBOutput.modelMetadata?.model ?? dependencies.model ?? getServerEnv().geminiModel`. Note `.env.example` documents `GEMINI_MODEL="gemini-2.5-flash"`; controlled live evaluations in `docs/ai-evaluation/` ran with `GEMINI_MODEL=gemini-3.5-flash-lite` in local dev.
- **Execution stages inside `analyzeRequirements()`:**
  1. **Input normalization & validation** (`normalizeAndValidateInput`) supporting single-source and multi-source payloads plus optional `projectSummary`.
  2. **Stage A (Per-Source Extraction):** Calls `runStructured` independently per source (`buildRequirementExtractionPromptParts`, `extract-requirements-v5`) to preserve `(sourceType, sourceLabel)` attribution.
  3. **Stage B (Independent Classification & Factor Scoring):** Strips prior Stage A classifications/scores (`sanitizeCandidatesForClassification`) and runs strict Stage B classification (`classify-requirements-v8`, `AI_CLASSIFICATION_STAGE_JSON_SCHEMA`, `validateAndNormalizeStageBClassification`).
  4. **Stage C (Context-Aware Missing Info & Clarifications):** Runs strict Stage C (`analyze-missing-info-v7`, `AI_MISSING_INFO_STAGE_JSON_SCHEMA`), checks raw `missingDecisions` for zero fabricated evidence (`validateMissingDecisionsIntegrity`), reconciles Stage C blockers against confirmed items (`reconcileStageCConflictsWithConfirmedRequirements`), and deduplicates `missingDecisions` cleanly (`deduplicateMissingDecisions`).
  5. **Stage E (Deterministic Grounding & Reference Integrity):** Enforces `assertAnalysisGrounded` (single-source) or `validateMultiSourceAnalysisGrounding` (multi-source) — throwing `GeminiGroundingError` fail-closed on any violation.
  6. **Stage D (Deterministic Importance Scoring & Draft Mapping):** Evaluates [`buildImportanceAssessment`](../src/lib/scoring/importance.ts#L62-L77) + [`formatImportanceRationale`](../src/lib/scoring/importance.ts#L94) in TypeScript and maps drafts with hardcoded `approvalStatus = "pending"`.

### Server-Side Usage Pattern

```ts
// Single-source or multi-source invocation (server-only):
const result = await analyzeRequirements({
  projectId: project.id,
  projectName: project.name,
  projectSummary: project.summary || null,
  sources: claimedRun.sources.map((s) => ({
    sourceLabel: s.sourceLabel,
    sourceType: s.sourceType,
    sourceText: s.sourceText,
  })),
});

// Deterministic mocked execution for unit/integration tests (no live API key):
const mockedResult = await analyzeRequirements(input, {
  generateStructured: mockGenerateStructuredOutput,
  model: "gemini-2.5-flash",
});
```

---

## 3. Input & Output Contracts

### AI Orchestration Input ([`src/lib/ai/analyze-requirements.ts`](../src/lib/ai/analyze-requirements.ts#L71-L91))

`AnalyzeRequirementsInput` accepts `projectId`, non-empty `projectName`, optional `projectSummary`, and either single-source `{ sourceLabel, sourceType, sourceText }` or multi-source `{ sources: AnalysisSourceInput[] }`.

### API Request Validation ([`src/lib/validation/ai-analysis.ts`](../src/lib/validation/ai-analysis.ts))

The backend Zod contracts are now aligned with AI module constraints:
- `MAX_ANALYSIS_SOURCES = 10`
- `MIN_SOURCE_TEXT_LENGTH = 20`
- `MAX_SOURCE_TEXT_LENGTH = 50_000` per source
- `MAX_AGGREGATE_SOURCE_TEXT_LENGTH = 180_000` total across sources
- `runAnalysisPayloadSchema`: strict union of `runAnalysisRequestSchema` (single source + `reanalysisMode`) and `multiSourceAnalysisRequestSchema` (unique `sourceTempKey` `max 60`, unique normalized `(sourceType, sourceLabel)`, `.min(1)` sources)
- `aiUnclearRequirementSchema`: now enforces `evidence.min(1)` matching Stage E grounding and `confirm` parity
- `Idempotency-Key` header: required on `POST /api/analysis` via `parseRequiredIdempotencyKeyHeader` in [`src/lib/api/handler.ts`](../src/lib/api/handler.ts)

### AI Orchestration Output ([`src/lib/ai/analyze-requirements.ts`](../src/lib/ai/analyze-requirements.ts#L98-L118))

1. **`requirements` (`AnalyzedRequirementDraft[]`):**
   - Ordered with `confirmedRequirements` first, then `unclearRequirements`.
   - `tempKey`: unique key across both buckets (`"req-1"`, `"req-2"`, ...).
   - `requirement.code`: sequential draft code `"REQ-001"`, `"REQ-002"`, ...
   - `requirement.classification`: `"confirmed" | "unclear"`.
   - `requirement.approvalStatus`: **Always `"pending"`** (`approvedBy: null`, `approvedAt: null`, `reviewerNotes: null`).
   - `requirement.importance`:
     - `factors`: `{ scopeImpact, timeCostImpact, dependencyImpact, urgency }` (`0..10`)
     - `weightedScore`: rounded to 2 decimal places (`Math.round(raw * 100) / 100`)
     - `priorityBand`: `"low" | "medium" | "high" | "critical"` computed from **unrounded** `rawScore`
     - `rationale`: populated via `formatImportanceRationale(candidate.importanceFactors, candidate.factorRationales)` (kept separate from `candidate.ambiguityNotes`, which maps to `structuredOutput` / `requirements.ambiguity_notes`).
   - `requirement.evidence`: non-empty array of `SourceEvidence` items with synthetic draft `id` (`"REQ-001-ev-1"` — must be resolved with run-slot provenance before persistence).
2. **`missingDecisions` (`AiMissingDecision[]`):** strictly separate gaps (`tempKey`, `title`, `description`, `impactSummary`, `severity`, `relatedRequirementTempKeys`, `suggestedQuestion`); zero fabricated `evidence`.
3. **`clarificationQuestions` (`AiClarificationQuestion[]`):** (`tempKey`, `question`, `context`, `recipientRole`, `targetMissingDecisionTempKey`, `targetRequirementTempKey`).
4. **`modelMetadata`:** `{ model, promptVersions: { extraction: "extract-requirements-v5", classification: "classify-requirements-v8", missingInfo: "analyze-missing-info-v7" } }`.

---

## 4. Deployed Supabase Architecture & Migration Summary (`000001`–`000008`)

All 9 migrations live in [`supabase/migrations/`](../supabase/migrations) and are already applied and behavioral-tested on `Brief Ready Development` (`ubgompdlvsubvhatafao`):

| Migration | Responsibility Implemented & Deployed |
| :--- | :--- |
| `20261205000001_initial_schema.sql` | Baseline 9 tables (`projects`, `requirements`, `requirement_evidence`, `missing_information`, `clarification_questions`, `clarification_responses`, `requirement_briefs`, `checklist_tasks`, `readiness_assessments`), initial RLS policies, `set_updated_at()`, checklist approval trigger |
| `20261207000001_fix_rls_and_trigger_hardening.sql` | Search-path & schema-qualified RLS/trigger hardening (`set_updated_at`, `enforce_checklist_requirement_approved`) |
| `20261207000002_project_sources_and_analysis_runs.sql` | Added `project_sources`, `analysis_runs` (`running \| completed \| failed`, `idempotency_key`, `request_hash`, `reanalysis_mode`, `claim_token`, `attempt_number`, `lease_expires_at`), and `analysis_run_sources` (immutable run source snapshots + `source_temp_key`) |
| `20261207000003_requirements_lifecycle_evidence_and_conflicts.sql` | Added `requirements` lifecycle columns (`ambiguity_notes`, `factor_rationales`, `analysis_run_id`, `superseded_by_run_id`, `conflicts_with_requirement_id`, `conflict_kind`, `superseded` approval state), `missing_information_requirements`, `clarification_questions.associated_requirement_ids`, `clarification_responses.evidence_target_requirement_ids`, `requirement_evidence` provenance columns, and `ON DELETE RESTRICT` integrity FKs |
| `20261207000004_readiness_metrics_and_checklist_refinements.sql` | Added `readiness_assessments.metrics`, `compute_project_readiness_metrics` (excluding `rejected` and `superseded` requirements), append-only briefs/readiness enforcement |
| `20261207000005_transactional_rpcs.sql` | Created 13 `SECURITY DEFINER` client RPCs + internal `supersede_pending_requirements()` (`SET search_path = ''`, owned by `postgres`) and server-side guards |
| `20261207000006_security_and_transactional_remediation.sql` | Tightened composite ownership FKs (`fk_analysis_run_sources_project_source_owned`, `fk_requirement_evidence_authoritative_run_slot`, `fk_requirement_evidence_project_source_owned`), strict atomic `review_clarification_response_atomic()`, terminal immutability triggers, and fail-closed provenance verification triggers |
| `20261207000007_role_grants_and_privilege_hardening.sql` | Enforced least-privilege ACLs: `authenticated` has `USAGE` only on `public`; `PUBLIC`, `anon`, and `service_role` have zero schema/table/RPC privileges; `projects` is archive-only (no `DELETE`); 7 workflow tables are `SELECT`-only for `authenticated`; `clarification_responses` is `SELECT, INSERT` (pending_review only via trigger); 13 client RPCs granted only to `authenticated`; `supersede_pending_requirements()` revoked from all API roles |
| `20261207000008_fix_analysis_run_greatest_least.sql` | Replaced invalid schema-qualified `pg_catalog.greatest`/`pg_catalog.least` with `greatest`/`least` in `claim_analysis_run()` and `renew_analysis_run_lease()` |

### Critical Security Boundary for Phase 4

Because migration `000007` revokes `USAGE` on `public` and all table/RPC privileges from `service_role`, **all Phase 4 Next.js API routes and services MUST execute via the authenticated user's SSR Supabase client** ([`createSupabaseServerClient()`](../src/lib/supabase/server.ts)) carrying the caller's Supabase Auth JWT — never `createSupabaseAdminClient()`.

Direct client mutations (`INSERT`/`UPDATE`/`DELETE`) are blocked (`42501`) on `project_sources`, `analysis_runs`, `analysis_run_sources`, `requirements`, `requirement_evidence`, `requirement_briefs`, and `readiness_assessments`; mutations on those entities MUST go through the deployed `SECURITY DEFINER` RPCs typed in [`src/types/database.ts`](../src/types/database.ts).

---

## 5. Grounding, Provenance & Deterministic Scoring Rules

### Grounding ([`src/lib/gemini/grounding.ts`](../src/lib/gemini/grounding.ts) & [`validateMultiSourceAnalysisGrounding`](../src/lib/ai/analyze-requirements.ts#L451-L541))
1. **Verbatim substring matching (`normalizeGroundingText`):** NFC + newline normalization + whitespace collapse while preserving exact casing, punctuation, and wording (`isExcerptGroundedInSource`).
2. **Mandatory evidence for all requirements:** Both `confirmedRequirements` and `unclearRequirements` require `>= 1` non-empty grounded evidence item.
3. **Multi-source attribution:** Evidence items must match an input source's exact `(sourceLabel, sourceType)` and appear verbatim in that source's text.
4. **Zero fabricated evidence on missing decisions:** `validateMissingDecisionsIntegrity` rejects any runtime `evidence !== undefined && evidence !== null` on `missingDecisions`.
5. **Fail-closed:** Any failure throws `GeminiGroundingError` before any DB persistence occurs.

### Deterministic Scoring ([`src/lib/scoring/importance.ts`](../src/lib/scoring/importance.ts))
- Exact weights (`IMPORTANCE_WEIGHTS`): `scopeImpact * 0.4 + timeCostImpact * 0.25 + dependencyImpact * 0.25 + urgency * 0.1` (`0..10` inputs, `Number.isFinite` validated).
- [`buildImportanceAssessment`](../src/lib/scoring/importance.ts#L62-L77) evaluates `priorityBand` (`critical >= 8`, `high >= 6`, `medium >= 4`, `low < 4`) from the **unrounded** score before rounding `weightedScore` to 2 decimals.
- [`formatImportanceRationale`](../src/lib/scoring/importance.ts#L94) formats `importance.rationale` solely from `factorRationales` (or deterministic factor summary), keeping `ambiguityNotes` isolated.
- AI `confirmed` NEVER sets `approvalStatus = "approved"` — every AI requirement enters as `"pending"`.

---

## 6. Transactional RPC & Provenance Persistence Sequence (Phase 4 Target)

Rather than issuing direct table inserts (which fail under `000006`/`000007` RLS & privileges), Phase 4 `POST /api/analysis` and service persistence must execute the deployed PostgreSQL workflow via user-JWT RPC calls in [`src/types/database.ts`](../src/types/database.ts#L777-L930):

```text
1. Authenticate & Verify Project Ownership
   └── requireAuthenticatedUser(requestId) -> SELECT projects WHERE id = p_project_id
       (404 NOT_FOUND if null; 403 FORBIDDEN if unowned; prior to claiming run or calling Gemini)

2. Claim Idempotent Leased Run (`claim_analysis_run`)
   ├── Compute deterministic SHA-256 `p_request_hash` over normalized payload + reanalysisMode
   ├── Pass `p_idempotency_key`, `p_request_hash`, `p_reanalysis_mode`, `p_model_name`,
   │   `p_prompt_versions`, `p_sources` (assigning `sourceTempKey`, `orderIndex`), `p_lease_seconds`
   ├── If returned `replayed === true && status === "completed"`: return stored run summary cleanly without re-running Gemini
   └── Otherwise receive `{ runId, claimToken, attemptNumber, sources: runSources[] }`

3. Execute AI Pipeline (`analyzeRequirements`)
   ├── Optionally extend lease on long multi-source runs via `renew_analysis_run_lease`
   ├── On any Gemini / Zod / grounding error: call `fail_analysis_run(p_run_id, p_claim_token, p_attempt_number, code, sanitizedMessage)` BEFORE returning mapped error (`503`/`504`/`502`)
   └── Map drafts with [`mapAiRequirementToDraft`](../src/services/requirement.service.ts#L159) + run-slot provenance (`resolveAnalysisRunSourceForAiEvidence`, `mapAiEvidenceToPersistedDraft`) so every evidence item carries `{ analysisRunId, analysisRunSourceId, sourceTempKey, projectSourceId, sourceType, sourceLabel }`

4. Atomic DB Completion (`complete_analysis_run_persistence`)
   ├── Pass `(p_run_id, p_claim_token, p_attempt_number, p_analysis_summary, p_requirements, p_missing_decisions, p_clarification_questions)`
   ├── PostgreSQL validates claim fencing, authoritative run-slot evidence provenance (via `trg_requirement_evidence_provenance`), resolves all `tempKey -> UUID` foreign keys and `associated_requirement_ids` atomically, forces `approval_status = 'pending'`, and (when `reanalysisMode = 'supersede_pending'`) runs internal `supersede_pending_requirements()` on prior `pending` / `needs_revision` AI rows while preserving `approved` rows
   └── Any DB validation error triggers atomic transaction rollback (0 partial rows persisted)
```

---

## 7. Error Handling Alignment ([`src/lib/api/handler.ts`](../src/lib/api/handler.ts#L38-L112))

`handleGeminiError` and `API_ERROR_CODES` are already implemented in `src/lib/api/handler.ts`, `src/lib/api/errors.ts`, and `src/types/enums.ts`:

| Failure Condition | Target HTTP | `ApiErrorCode` | Sanitization & Side-Effect Guarantee |
| :--- | :---: | :--- | :--- |
| `ZodError` | `400` | `VALIDATION_ERROR` | Structured `issues`; no AI call; no DB writes |
| Missing/expired session | `401` | `UNAUTHORIZED` | No AI call; no DB writes |
| Cross-user ownership failure | `403` | `FORBIDDEN` | No AI call; no DB writes |
| Missing project/resource | `404` | `NOT_FOUND` | No AI call; no DB writes |
| Stale lease/claim token or idempotency payload mismatch | `409` | `CONFLICT` | Maps `[CONFLICT]` from RPCs; no overwrites |
| Payload size limit exceeded | `413` | `PAYLOAD_TOO_LARGE` | Enforced on `POST /api/analysis` limits |
| `DomainInvariantError` | `422` | `UNPROCESSABLE_ENTITY` | Atomic rollback; zero partial state |
| `GeminiConfigurationError` | `503` | `CONFIGURATION_ERROR` | `GEMINI_API_KEY` missing/placeholder; no request |
| `GeminiTimeoutError` | `504` | `GATEWAY_TIMEOUT` | Aborts signal; marks claimed run `failed` cleanly |
| `GeminiUpstreamError` | `502` | `UPSTREAM_ERROR` | Secrets redacted via `sanitizeGeminiErrorMessage()` |
| `GeminiInvalidOutputError` | `502` | `AI_INVALID_OUTPUT` | Emits `reason` + `issueCount`; zero requirements persisted |
| `GeminiGroundingError` | `502` | `GROUNDING_ERROR` | Emits `issueCount` + `issueCodes`; zero requirements persisted |

---

## 8. Remaining Phase 4 Backend Integration Tasks

1. **Completed (`P4.1`–`P4.5`):**
   - `P4.1` SSR auth context & PostgREST error/redaction foundation (`src/lib/auth/session.ts`, `src/lib/api/db-errors.ts`, `src/lib/api/errors.ts`).
   - `P4.2` Project & source RPC/RLS integration including Migration `000009` (`src/services/project.service.ts`, `/api/projects*`).
   - `P4.3`–`P4.5` Combined analysis-run lifecycle, AI orchestration (`analyzeRequirements()` + `src/services/ai/*`), serialized lease heartbeat (`270s` hard ceiling, `maxDuration = 300`), atomic `complete_analysis_run_persistence` (`src/services/analysis-persistence.ts`), `D01` completed replay hydration, and `ProjectWorkspaceShell.handleRunAnalysis()` fix.
2. **Preserve Dev Baseline Policy (`D17`):** Retain the `29` isolated synthetic Phase 3.3.3 rows cleanly in `ubgompdlvsubvhatafao`; future live suites must provision unique ephemeral accounts and clean up only their own records.
3. **Implement Remaining Domain Services via User-JWT RPCs & Direct-RLS Queries (`P4.6`–`P4.10`):**
   - `SupabaseRequirementService` (`src/services/requirement.service.ts`, `P4.6`): `SELECT` + `review_requirement_approval`, `create_requirement_with_evidence`, `update_requirement_details`, `add_client_instruction_evidence`.
   - `SupabaseClarificationService` (`src/services/clarification.service.ts`, `P4.7`): `clarification_questions` CRUD + `pending_review` `clarification_responses` insert + `review_clarification_response_atomic`.
   - `SupabaseBriefService` & `SupabaseChecklistService` & `SupabaseReadinessService` (`P4.8`–`P4.10`): `create_requirement_brief_version`, `update_requirement_brief_section`, direct-RLS `checklist_tasks` CRUD, `compute_project_readiness_metrics`, `record_readiness_assessment`.
4. **Update Remaining Route Handlers & Full Integration/E2E Tests (`P4.6`–`P4.11`):** Wire `requirements`, `clarifications`, `brief`, `tasks`, `readiness`, replace remaining `501` assertions in [`tests/integration/api-routes.test.ts`](../tests/integration/api-routes.test.ts), and execute full `P4.11` security + Playwright E2E coverage.

---

## 9. Acceptance Gates for Phase 4 Completion

- [x] `npm run typecheck`, `npm run lint`, `npm run test`, `npm run verify`, and `npm run build` pass cleanly for `P4.1`–`P4.5`.
- [x] Live end-to-end verification on `ubgompdlvsubvhatafao` confirms auth isolation (`404` ownership masking), idempotent `claim_analysis_run` + `D01` hydrated replay without re-invoking Gemini, `complete_analysis_run_persistence` atomic rollback on invalid refs, `supersede_pending` preservation of `'approved'` requirements, lease renewal, stale claim fencing (`[CONFLICT]`), and zero runtime usage of `service_role`.
- [ ] Complete `P4.6`–`P4.11` gates: `approval_status = "pending"` manual edits/review (`P4.6`), atomic clarification evidence attachment (`review_clarification_response_atomic`, `P4.7`), brief versioning (`P4.8`), checklist approval guard (`P4.9`), readiness metric exclusions (`rejected` / `superseded`, `P4.10`), and full E2E verification (`P4.11`).
