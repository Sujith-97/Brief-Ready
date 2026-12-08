# BriefReady — Phase 4 Backend Integration Plan

- **Audit Date:** 2026-12-07 (Phase 4 Completion & `P4.11` Live Verification Update: `2026-12-08`)
- **Branch:** `sujith/ai-requirement-intelligence`
- **Baseline Commit:** `1adf6c7df361066834a256d3d8503387965c90d4` (`1adf6c7`)
- **Target Database:** Supabase Cloud Development (`ubgompdlvsubvhatafao`, `ap-northeast-2`, PostgreSQL `17.12.0.002`)
- **Database State Reference:** [`docs/deployment/supabase-development-state.md`](../deployment/supabase-development-state.md)

---

## 1. Executive Summary & Implementation Completion Status

BriefReady has **completed all Phase 4 milestones (`P4.1`–`P4.11`)**. All `8` API route groups (`src/app/api/*`), `9` domain/AI service modules (`src/services/*`), deterministic scoring (`importance.ts`, `readiness.ts`, `brief-freshness.ts`), SQL migrations `000001`–`000011`, and the full end-to-end developer UI (`W1`–`W10`) are implemented and verified against Supabase Cloud (`ubgompdlvsubvhatafao`) and live Google Gemini (`gemini-2.5-flash`).

### Verified Workspace Architecture

- **No `src/backend/` directory exists.** All server runtime code lives under:
  - `src/app/api/*` — 8 Next.js App Router route groups (`analysis`, `projects`, `projects/[projectId]`, `requirements`, `clarifications`, `brief`, `tasks`, `readiness`)
  - `src/services/*` — 9 domain/AI service modules orchestrated via `src/services/index.ts` and `src/services/types.ts`
  - `src/lib/*` — authentication (`src/lib/auth/session.ts`), SSR/browser Supabase clients (`src/lib/supabase/server.ts`, `src/lib/supabase/client.ts`, `src/lib/supabase/middleware.ts`), error/request handlers (`src/lib/api/errors.ts`, `src/lib/api/handler.ts`, `src/lib/api/response.ts`), env parsing (`src/lib/env.ts`, `src/lib/env.server.ts`), AI orchestration (`src/lib/ai/analyze-requirements.ts`), deterministic scoring (`src/lib/scoring/importance.ts`, `src/lib/scoring/readiness.ts`), domain guards (`src/lib/domain-guards.ts`), and Zod schemas (`src/lib/validation/*.ts`)
  - `src/prompts/*` — versioned Gemini prompt templates
  - `src/types/*` — generated `Database` types (`database.ts`), domain models (`domain.ts`), API envelopes (`api.ts`), and enums (`enums.ts`)
  - `src/components/*` & `src/app/(workspace)/*` — UI workspace shells and pages (including `ProjectWorkspaceShell`, `ProjectForm`, `ApprovalActions`, `ReadinessPanel`, and workspace routes `dashboard`, `projects`, `projects/[projectId]`, `clarifications`, `settings`)
  - `src/middleware.ts` — invokes `updateSupabaseSession()` to refresh Supabase Auth cookies (`supabase.auth.getUser()`)

### Current Component Implementation Status

| Layer | Current State | Phase 4 Action Required |
|---|---|---|
| **Auth & SSR Session** | `src/middleware.ts`, `src/lib/supabase/middleware.ts`, `src/lib/supabase/server.ts` (`createSupabaseServerClient`), and `src/lib/auth/session.ts` (`requireAuthenticatedUser`, `assertResourceOwnership`) exist | Wire per-request authenticated SSR client cleanly into service layer; ensure `createSupabaseAdminClient` remains unused for `public.*` operations |
| **API Error & Request Handling** | `src/lib/api/handler.ts`, `src/lib/api/errors.ts`, `src/lib/api/response.ts` handle Zod, Gemini, domain, and `NotImplementedServiceError` (`501`) | Add PostgREST / PostgreSQL SQLSTATE & RPC tag (`[NOT_FOUND]`, `[CONFLICT]`, `[VALIDATION_ERROR]`, `[UNPROCESSABLE_ENTITY]`, `[UNAUTHORIZED]`) -> HTTP mapper |
| **Service Layer (`src/services/*`)** | **`P4.1`–`P4.10` Implemented:** `SupabaseProjectService`, `SupabaseAnalysisRunService`, `SupabaseAnalysisOrchestrationService`, `SupabaseRequirementService` (`GET` hydration, `review_requirement_approval`, `update_requirement_details`), `SupabaseClarificationService` (`listByProject`, `createQuestion`, `updateQuestion`, `updateMissingInformation`, `submitResponse`, `reviewResponse`), `SupabaseBriefService` (deterministic brief assembly + shared `computeBriefFreshness()` + `create_requirement_brief_version` + `update_requirement_brief_section` + `000010` finalized immutability), `SupabaseChecklistService` (`listByProject`, `createTask`, `generateFromApproved`, `updateTask`, `deleteTask`), `SupabaseReadinessService` (`getReadiness` non-mutating + staleness detection; `assessProject` persisting via `record_readiness_assessment` + lifecycle validation), `analysis-persistence.ts`, `GeminiExtractionService`, `GeminiClassificationService`, `GeminiMissingInfoService` | All core Phase 4 services wired to RLS-scoped queries and transactional RPCs |
| **API Routes (`src/app/api/*`)** | **`P4.1`–`P4.10` Complete:** All 8 route groups (`/api/projects*`, `/api/analysis`, `/api/requirements`, `/api/clarifications`, `/api/brief`, `/api/tasks`, `/api/readiness`) implemented and tested with zero remaining `501 NOT_IMPLEMENTED` endpoints | Maintain contracts through `P4.11` live E2E hardening |
| **AI Pipeline** | **Integrated (`P4.4 + P4.5` Combined):** `SupabaseAnalysisOrchestrationService` reads claimed `analysis_run_sources.source_text`, runs `analyzeRequirements()` under serialized `renew_analysis_run_lease` heartbeats + `270s` hard timeout, and completes atomically via `complete_analysis_run_persistence` (with `D01` completed replay hydration) | Preserved cleanly; future multi-source Stage A bounding configurable if host limits narrow |
| **Database (`ubgompdlvsubvhatafao`)** | Migrations `000001`–`000011` applied (`13` tables, transactional + source-write + finalized-brief + checklist generation + readiness RPCs, privilege hardening); zero pending migrations | Keep database contracts intact; retain the `29` isolated Phase 3.3.3 rows and isolate new tests by unique identifiers |
| **Workspace UI** | `ProjectWorkspaceShell` integrates sources (`P4.2.7`), AI analysis (`P4.5`), requirement review/editing (`P4.6`), `Clarifications` workflow (`P4.7`), editable `Brief` tab (`P4.8`), requirement-linked `Checklist` tab (`P4.9`), and explainable `Readiness` tab + lifecycle gating (`P4.10`) | Proceed to `P4.11` end-to-end security & failure-recovery verification |

### Complete Accounted-For API Routes & Services Inventory

| Category | Accounted-For Files | Target Milestone(s) |
|---|---|---|
| **API Routes (8)** | `src/app/api/projects/route.ts`, `src/app/api/projects/[projectId]/route.ts`, `src/app/api/analysis/route.ts`, `src/app/api/requirements/route.ts`, `src/app/api/clarifications/route.ts`, `src/app/api/brief/route.ts`, `src/app/api/tasks/route.ts`, `src/app/api/readiness/route.ts` | `P4.1`–`P4.10` |
| **Services (9)** | `src/services/project.service.ts`, `src/services/requirement.service.ts`, `src/services/clarification.service.ts`, `src/services/brief.service.ts`, `src/services/checklist.service.ts`, `src/services/readiness.service.ts`, `src/services/ai/extraction.service.ts`, `src/services/ai/classification.service.ts`, `src/services/ai/missing-info.service.ts` | `P4.1`–`P4.10` |
| **Service Registry & Types** | `src/services/index.ts`, `src/services/types.ts` | `P4.1`, `P4.4`–`P4.10` |

---

## 2. Critical Blockers Identified Before Phase 4 Coding

1. **Missing PostgREST / PostgreSQL Error-to-HTTP Mapper (`src/lib/api/handler.ts`):**
   `handleRouteError` only maps `AppError`, `GeminiError`, `NotImplementedServiceError`, `DomainInvariantError` (`422`), and `ZodError` (`400`). Any `PostgrestError` from Supabase (`P0002` / `[NOT_FOUND]`, `P0001` / `[CONFLICT]`, `23505`, `23503`, `23514`, `22P02`, `[VALIDATION_ERROR]`, `[UNPROCESSABLE_ENTITY]`, `[UNAUTHORIZED]`, `42501`) currently collapses into `500 INTERNAL_ERROR`.
2. **AI Output-to-RPC Persistence Shape Mismatches (`src/lib/ai/analyze-requirements.ts` vs `complete_analysis_run_persistence`):**
   - `RequirementExtractionService.extract()` in `src/services/types.ts` models a single-source `ExtractionInput` -> `AiAnalysisStructuredOutput` contract, whereas `analyzeRequirements()` handles 1–10 sources with `projectSummary` and returns `AnalyzeRequirementsResult`.
   - `buildScoredRequirementDraft()` sets `importance.rationale` via `formatImportanceRationale()` and does **not** attach `factorRationales` or `ambiguityNotes` onto `AnalyzedRequirementDraft.requirement`. Those fields live on `result.structuredOutput.confirmedRequirements` and `result.structuredOutput.unclearRequirements` and must be joined by `tempKey` when constructing `p_requirements` for `complete_analysis_run_persistence`.
   - `complete_analysis_run_persistence` reads `weightedScore` and `importanceRationale` on each requirement JSON item, whereas domain `Requirement` nests them under `importance.weightedScore` and `importance.rationale`.
   - Single-source API input (`runAnalysisRequestSchema`) has no `sourceTempKey`, requiring normalization to `[{ sourceTempKey: "src-1", ... }]` prior to deterministic SHA-256 `p_request_hash` calculation and `claim_analysis_run`.
3. **Serverless Request Timeout vs Sequential Multi-Source Gemini Calls:**
   `analyzeRequirements()` runs `N + 2` sequential Gemini calls (`30s` default timeout each, up to `12` calls = `~360s` worst case for 10 sources; live single-source runs averaged `17–23s`). Running 10-source analysis inside a synchronous Next.js route risks gateway timeouts without explicit runtime budget decisions and mid-run `renew_analysis_run_lease` heartbeats.
4. **Domain / Validation / Route / DB Contract Gaps:**
   Several Zod schemas and route handlers diverge from deployed RPC parameters and non-null database columns (cataloged in Section 5), and `ProjectWorkspaceShell.handleRunAnalysis()` treats `HTTP 200` responses as errors.
5. **Service-Role ACL Lockout & Retained Phase 3.3.3 Test Fixtures:**
   Migration `000007` blocks `createSupabaseAdminClient()` from accessing `public.*`; all Phase 4 routes/services must operate through `createSupabaseServerClient()` (authenticated user JWT). Separately, `29` isolated synthetic Phase 3.3.3 rows (`2` `@example.test` users, `2` archived projects, `25` child rows) are intentionally retained in `ubgompdlvsubvhatafao` for now, must not be deleted, and do not block Phase 4 integration when tests use unique identifiers and isolated records.

---

## 3. End-to-End User Workflow Mapping

| # | User Workflow | Entry Point / UI | API Route(s) | Service(s) | Primary Tables & Deployed RPCs | Milestone(s) |
|---|---|---|---|---|---|---|
| **W1** | Sign in & session establishment | Supabase Auth UI / cookie session via `src/middleware.ts` | Indirect (`requireAuthenticatedUser()` on all `/api/*`) | `src/lib/auth/session.ts`, `src/lib/supabase/server.ts`, `src/lib/supabase/client.ts` | `auth.users`, `auth.sessions`; SSR JWT bound to `auth.uid()` | `P4.1`, `P4.11` |
| **W2** | Create, inspect, update & archive project | `src/app/(workspace)/projects/page.tsx`, `src/components/projects/project-form.tsx` | `GET/POST /api/projects`, `GET/PATCH /api/projects/[projectId]` | `src/services/project.service.ts` | `projects`, `project_sources` (`authenticated` holds `SELECT/INSERT/UPDATE`, no `DELETE`) | `P4.1`, `P4.2` |
| **W3** | Submit sources & claim idempotent analysis run | `src/components/projects/project-workspace-shell.tsx` (`handleRunAnalysis`) | `POST /api/analysis` (with `Idempotency-Key` header) | `src/services/ai/*` + `analyzeRequirements()` orchestration | `claim_analysis_run`, `renew_analysis_run_lease`, `fail_analysis_run`, `project_sources`, `analysis_runs`, `analysis_run_sources` | `P4.3`, `P4.4` |
| **W4** | Execute multi-source AI analysis & persist requirements/questions atomically | Server orchestration during `POST /api/analysis` | `POST /api/analysis` | `src/services/ai/extraction.service.ts`, `classification.service.ts`, `missing-info.service.ts`, `src/lib/ai/analyze-requirements.ts` | `complete_analysis_run_persistence` (internal `supersede_pending_requirements`), `requirements`, `requirement_evidence`, `missing_information`, `missing_information_requirements`, `clarification_questions` | `P4.4`, `P4.5` |
| **W5** | Inspect requirements with grounded evidence provenance | `src/app/(workspace)/projects/[projectId]/page.tsx` | `GET /api/requirements?projectId=...` | `src/services/requirement.service.ts` | `requirements`, `requirement_evidence`, `clarification_questions` (`clarificationIds` hydration) | `P4.5`, `P4.6` |
| **W6** | Review, manually create, edit & add client-instruction evidence to requirements | `src/components/requirements/ApprovalActions.tsx` | `PATCH /api/requirements` (+ manual create/update/evidence routes/actions TBD) | `src/services/requirement.service.ts` | `review_requirement_approval`, `create_requirement_with_evidence`, `update_requirement_details`, `add_client_instruction_evidence`, `enforce_requirement_lifecycle_invariants` trigger | `P4.6` |
| **W7** | Manage missing information & clarification questions (`sent`, dismiss/resolve) | `src/app/(workspace)/clarifications/page.tsx` | `GET/PATCH /api/clarifications` | `src/services/clarification.service.ts` | `missing_information`, `missing_information_requirements`, `clarification_questions`, `clarification_responses` | `P4.7` |
| **W8** | Submit & atomically review client clarification responses into approved evidence | `src/app/(workspace)/clarifications/page.tsx` | `POST/PATCH /api/clarifications` | `src/services/clarification.service.ts` | `clarification_responses` (`pending_review`), `review_clarification_response_atomic`, `enforce_clarification_response_lifecycle` & `enforce_requirement_evidence_provenance` triggers | `P4.7` |
| **W9** | Generate versioned requirement briefs & edit section text/brief status | `src/app/(workspace)/projects/[projectId]/page.tsx` | `GET/POST/PATCH /api/brief` | `src/services/brief.service.ts` | `create_requirement_brief_version`, `update_requirement_brief_section`, `requirement_briefs` (`sections` jsonb) | `P4.8` |
| **W10** | Create/update engineering checklist tasks & compute/record readiness | `src/components/checklist/ReadinessPanel.tsx`, `src/app/(workspace)/dashboard/page.tsx` | `GET/POST/PATCH /api/tasks`, `GET/POST /api/readiness` | `src/services/checklist.service.ts`, `src/services/readiness.service.ts` | `checklist_tasks` (`enforce_checklist_requirement_approved` trigger), `compute_project_readiness_metrics`, `record_readiness_assessment`, `readiness_assessments`, `projects.readiness_score` | `P4.9`, `P4.10` |

---

## 4. AI-to-Backend Execution & Persistence Sequence (`P4.3`–`P4.5`)

```mermaid
sequenceDiagram
  autonumber
  participant UI as "Client / Workspace Shell"
  participant API as "POST /api/analysis"
  participant DB as "Supabase Postgres (User JWT)"
  participant AI as "analyzeRequirements (Gemini + Scoring)"

  UI->>API: POST /api/analysis + Idempotency-Key
  API->>API: Validate body + normalize single/multi source -> [{sourceTempKey}] + SHA-256 requestHash
  API->>DB: RPC claim_analysis_run(p_project_id, key, hash, mode, model, prompts, sources, lease)
  alt Replay (replayed = true, completed run)
    DB-->>API: { replayed: true, runId, analysisSummary, resultSummary, sources }
    API->>DB: Hydrate or return replay payload (see Unresolved Decisions)
    API-->>UI: HTTP 200 ok + meta.replayed = true
  else Hash mismatch / Active lease / Archived project
    DB-->>API: P0001 [CONFLICT]
    API-->>UI: HTTP 409 CONFLICT
  else Fresh Claim or Expired Lease Reclaim (replayed = false)
    DB-->>API: { replayed: false, runId, attemptNumber, claimToken, projectSummary, sources }
    API->>AI: Stage A (Extract) -> renew_analysis_run_lease -> Stage B (Classify) -> renew_analysis_run_lease -> Stage C (MissingInfo + Scoring + Grounding)
    alt AI / Timeout / Validation Failure
      AI-->>API: GeminiError / Error
      API->>DB: RPC fail_analysis_run(runId, claimToken, attemptNumber, code, message)
      API-->>UI: HTTP 502 / 503 / 504 / 422
    else AI Success
      API->>API: Join result.requirements + result.structuredOutput by tempKey -> build p_requirements, p_missing_decisions, p_clarification_questions
      API->>DB: RPC complete_analysis_run_persistence(runId, claimToken, attemptNumber, summary, p_requirements, p_missing_decisions, p_clarification_questions)
      DB-->>API: { analysisRun, persisted, tempKeyMap }
      API-->>UI: HTTP 200 ok + persisted run result
    end
  end
```

---

## 5. Contract, Schema, Validation & UI Reconciliation Matrix

| # | Mismatch Area | Current Codebase State | Deployed Supabase Reality | Reconciliation Required in Phase 4 | Target Milestone |
|---|---|---|---|---|---|
| **C1** | **PostgREST Error Mapping** | `src/lib/api/handler.ts` does not inspect `PostgrestError` codes/messages | RPCs/triggers raise `P0002` `[NOT_FOUND]`, `P0001` `[CONFLICT]`, `[VALIDATION_ERROR]`, `[UNPROCESSABLE_ENTITY]`, `[UNAUTHORIZED]`, PG `23505`/`23503`/`23514`/`22P02`/`42501` | Add centralized PostgreSQL/PostgREST mapper in `src/lib/api/handler.ts` returning sanitized `400/401/403/404/409/422` without raw SQL leaks | `P4.1` |
| **C2** | **Ownership Status Code Docs** | `assertResourceOwnership()` (`src/lib/auth/session.ts`) returns `404`; `docs/API_CONTRACTS.md` still mentions `403` and `501` starter behavior | RLS & SECURITY DEFINER RPCs raise `P0002 [NOT_FOUND]` when ownership fails (`404`) | Standardize `docs/API_CONTRACTS.md` on `404 NOT_FOUND` ownership masking & update implemented endpoint status table | `P4.1` |
| **C3** | **Project Query Filtering** | `GET /api/projects` reads only `projectId` and `status` from `url.searchParams` and ignores `queryResult.data` when calling `listProjects({ userId })` | `projects` supports `owner_id`, `status`, pagination, `id` filtering | Extract `page`/`pageSize` too and pass parsed `projectQuerySchema` fields to `src/services/project.service.ts` | `P4.2` |
| **C4** | **Single-Source Normalization** | `src/app/api/analysis/route.ts` parses `runAnalysisPayloadSchema`, whose single-source branch (`runAnalysisRequestSchema`) has no `sourceTempKey` | `claim_analysis_run` requires `p_sources` JSON array (`1..10`) with unique `sourceTempKey` (`1..60`) and normalized `(sourceType, sourceLabel)` | Normalize single-source payloads to `[{ sourceTempKey: "src-1", ... }]` before deterministic hashing and RPC call | `P4.3` |
| **C5** | **AI Service vs Orchestrator Signature** | `RequirementExtractionService.extract()` (`src/services/types.ts`) expects single-source `ExtractionInput` -> `AiAnalysisStructuredOutput` | `claim_analysis_run` persists multi-source `sources[]` + `projectSummary`; `analyzeRequirements()` consumes multi-source arrays | Refactor `src/services/ai/*` interfaces and `analyzeRequirements()` wiring to accept claimed run context (`sources[]`, `projectSummary`, lease callback) | `P4.4` |
| **C6** | **AI Persistence Field Projection** | `buildScoredRequirementDraft()` (`src/lib/ai/analyze-requirements.ts`) omits `factorRationales` & `ambiguityNotes` from `AnalyzedRequirementDraft.requirement`; domain uses `importance.weightedScore` / `importance.rationale` | `complete_analysis_run_persistence` expects flat `weightedScore`, `importanceRationale`, `factorRationales`, `ambiguityNotes` per item in `p_requirements` | Join `result.requirements` with `result.structuredOutput` by `tempKey` and flatten importance score/rationale in persistence mapper | `P4.5` |
| **C7** | **Manual Requirement Creation** | `createRequirementInputSchema` requires client `code` (`max 40`) and lacks `factorRationales`/`ambiguityNotes`; `POST /api/requirements` does not exist | `create_requirement_with_evidence` allocates `REQ-###` server-side; `requirements` table is `SELECT`-only for `authenticated` | Remove client-required `code` (or clarify server allocation), add `factorRationales`/`ambiguityNotes` validation, add `POST /api/requirements` (see Unresolved Decisions) | `P4.6` |
| **C8** | **Requirement Approval Notes & Edit/Evidence Routes** | `requirementApprovalActionSchema` has `{ requirementId, approvalStatus, reviewerNotes? }` without `clearNotes`; `PATCH /api/requirements` only routes approval actions | `review_requirement_approval` accepts `p_clear_notes boolean`; `update_requirement_details` & `add_client_instruction_evidence` handle edits & manual evidence | Add optional `clearNotes` flag to schema/PATCH handler and expose endpoints/actions for `update_requirement_details` & `add_client_instruction_evidence` | `P4.6` |
| **C9** | **Domain Hydration Joins** | `MissingInformation` requires `clarificationQuestionId`; `Requirement` requires `evidence[]` + `clarificationIds[]`; `ClarificationQuestion` requires `responses[]` | Normalized relational tables (`requirement_evidence`, `missing_information`, `clarification_questions`, `clarification_responses`) | Build explicit RLS-scoped relational hydration queries per read endpoint | `P4.5`–`P4.7` |
| **C10** | **Clarification Question & Missing-Info Mutations** | `src/app/api/clarifications/route.ts` only handles response submission (`POST`) & response review (`PATCH`) | `authenticated` holds direct DML/RLS grants on `clarification_questions` (`sent` status, text/associations) and `missing_information` (`dismissed`/`resolved`) | Extend `/api/clarifications` actions (or sub-routes) for sending clarification questions and dismissing/resolving missing information | `P4.7` |
| **C11** | **Brief Flags & Brief Status** | `generateBriefInputSchema` carries `includeUnresolvedBlockers` (dropped by `POST /api/brief`); `updateBriefSectionInputSchema` lacks `status` and uses `sectionId: uuidSchema` | `create_requirement_brief_version` versions `requirement_briefs`; `update_requirement_brief_section` takes `p_section_id text` and updates brief-level `p_status` (`draft` \| `ready_for_review` \| `finalized`) | Plumb `includeUnresolvedBlockers`, enforce UUID section `id`s during generation, and add optional `status` to `updateBriefSectionInputSchema` | `P4.8` |
| **C12** | **Checklist Importance & Date Format** | `createChecklistTaskInputSchema` lacks `importanceScore`; `dueDate` uses `.max(40)` rather than strict `YYYY-MM-DD` validation | `checklist_tasks.importance_score` is `NOT NULL` (`numeric(4,2)`, no default); `due_date` is PostgreSQL `date` | Derive server-side `importanceScore` from target approved requirement or require it explicitly; enforce `YYYY-MM-DD` `dueDate` regex/date check | `P4.9` |
| **C13** | **Readiness `GET` vs `POST` Semantics** | Both `GET /api/readiness` and `POST /api/readiness` call `readinessService.assessProject()` | `compute_project_readiness_metrics` is read-only; `record_readiness_assessment` mutates `readiness_assessments` and `projects.readiness_score` | Separate read-only inspection (`GET`) vs snapshot persistence (`POST`) — confirm exact behavior in Unresolved Decisions | `P4.10` |
| **C14** | **Workspace UI `HTTP 200` Handling** | `ProjectWorkspaceShell.handleRunAnalysis()` (`src/components/projects/project-workspace-shell.tsx`) formats `response.ok` (`200`) into the error message branch | Implemented `POST /api/analysis` returns `HTTP 200` `{ ok: true, data, meta }` | Update `handleRunAnalysis()` to process `response.ok && payload.ok` and refresh workspace state | `P4.5` |

---

## 6. Milestone Dependency Graph & Critical Path

```mermaid
flowchart LR
  P41["P4.1: Supabase & Handler Foundation (Medium)"] --> P42["P4.2: Project & Source Management (Medium)"]
  P41 --> P46["P4.6: Requirement Review & Manual Edits (High)"]
  P42 --> P43["P4.3: Analysis Run Claim & Idempotency (High)"]
  P43 --> P44["P4.4: AI Orchestration & Lease Renewal (Very High)"]
  P44 --> P45["P4.5: Atomic Persistence & Evidence Hydration (Very High)"]
  P45 --> P46
  P45 --> P47["P4.7: Missing Info & Clarifications (High)"]
  P46 --> P47
  P46 --> P48["P4.8: Brief Generation & Versioning (Medium)"]
  P47 --> P48
  P46 --> P49["P4.9: Checklist & Task Generation (Medium)"]
  P48 --> P410["P4.10: Readiness & Project Lifecycle (Medium)"]
  P49 --> P410
  P410 --> P411["P4.11: Live E2E, Security & Recovery Suite (High)"]
```

- **Critical Path (`8` sequential stages):** `P4.1 -> P4.2 -> P4.3 -> P4.4 -> P4.5 -> P4.6 -> P4[8/9] -> P4.10 -> P4.11`
- **Parallelizable Lanes Once Upstream Completes:**
  - After `P4.5` + `P4.6`: `P4.7` (Clarifications), `P4.8` (Brief — after `P4.7` blocker wiring or alongside once requirement approval settles), and `P4.9` (Checklist) can proceed concurrently across separate engineers/branches.
- **Relative Complexity Summary:**
  - **Low:** None (all milestones integrate live RLS/RPC transactions or contracts)
  - **Medium:** `P4.1`, `P4.2`, `P4.8`, `P4.9`, `P4.10`
  - **High:** `P4.3`, `P4.6`, `P4.7`, `P4.11`
  - **Very High:** `P4.4`, `P4.5`

---

## 7. Detailed Milestone Plan (`P4.1`–`P4.11`)

### Milestone P4.1: Supabase Client & Backend Foundation

- **Estimated Complexity:** Medium

1. **Objective:**
   Establish the RLS-first database execution foundation, PostgreSQL/PostgREST error-to-HTTP translation, service context injection, and API contract documentation consistency before integrating any domain services.

2. **Files likely to change:**
   - `src/lib/api/handler.ts`
   - `src/lib/api/errors.ts`
   - `src/lib/api/response.ts`
   - `src/lib/auth/session.ts`
   - `src/lib/supabase/server.ts`
   - `src/services/types.ts`
   - `src/services/index.ts`
   - `docs/API_CONTRACTS.md`

3. **Dependencies:**
   - None (foundation milestone; relies on applied migrations `000001`–`000008` in `ubgompdlvsubvhatafao`).

4. **Database operations:**
   - Standardize server route/service database access strictly on `createSupabaseServerClient()` (SSR cookie session + `anon` key + authenticated user JWT so `auth.uid()` resolves inside RLS and `SECURITY DEFINER` RPCs).
   - Explicitly forbid `createSupabaseAdminClient()` (`service_role`) inside any Next.js route or `src/services/*` module (`000007` revokes `public.*` grants from `service_role`).
   - Map PostgreSQL / PostgREST error payloads:
     - `P0002` or `[NOT_FOUND]` -> `404 NOT_FOUND`
     - `P0001` with `[CONFLICT]` or PG `23505` / `23503` -> `409 CONFLICT`
     - `[VALIDATION_ERROR]` or PG `23514` / `22P02` -> `400 VALIDATION_ERROR`
     - `[UNPROCESSABLE_ENTITY]` or domain trigger invariant violations -> `422 UNPROCESSABLE_ENTITY`
     - `[UNAUTHORIZED]` -> `401 UNAUTHORIZED`
     - PG `42501` -> `403 FORBIDDEN` (never exposing table/policy names in messages; internal logs sanitized via `sanitizeErrorForLog`)

5. **API contracts:**
   - Preserve `{ ok: true, data, meta: { requestId, timestamp, replayed? } }` and `{ ok: false, error: { code, message, details? }, meta }` envelopes across all routes.
   - Reconcile `docs/API_CONTRACTS.md` with `assertResourceOwnership()` (`404 NOT_FOUND` masking rather than `403` for unowned resources).
   - Provide helper for propagating `supabase` SSR client in `ServiceContext` (`src/services/types.ts`) rather than instantiating separate clients inside each service call.

6. **Acceptance criteria:**
   - Unconfigured Supabase/env throws clean `503 CONFIGURATION_ERROR` via existing env checks.
   - Missing/invalid session consistently returns `401 UNAUTHORIZED`.
   - Simulated `PostgrestError` values map deterministically to `400`, `401`, `403`, `404`, `409`, and `422` without raw Postgres internals in HTTP JSON responses.
   - Zero imports or calls to `createSupabaseAdminClient()` in API routes or domain services.

7. **Unit tests:**
   - Add targeted unit specs testing `handleRouteError` with mocked `PostgrestError` codes (`P0002`, `P0001`, `23505`, `23503`, `23514`, `22P02`, `42501`) and `[TAG]` prefixes (`[CONFLICT]`, `[NOT_FOUND]`, `[VALIDATION_ERROR]`, `[UNPROCESSABLE_ENTITY]`).
   - Test `sanitizeErrorMessage` / `sanitizeErrorForLog` to confirm secrets and SQL details are scrubbed.

8. **Integration tests:**
   - Verify SSR `createSupabaseServerClient()` resolves `auth.uid()` when a user JWT cookie is supplied and rejects unauthenticated requests cleanly.

9. **Security tests:**
   - Confirm `404` ownership-masking behavior and confirm `createSupabaseAdminClient()` fails or is unreferenced in API routes (`rg` / static assertion).

10. **Risks:**
    - Over-broad substring matching on PostgreSQL error strings could misclassify genuine `500` database failures as `4xx`; use strict `[TAG]` prefixes and exact SQLSTATE codes first.

11. **Definition of done:**
    - Unit tests for all error mappings pass; `docs/API_CONTRACTS.md` updated cleanly; TypeScript compilation passes with zero strict-mode regressions.

---

### Milestone P4.2: Project & Source Management

- **Estimated Complexity:** Medium
- **Status (`P4.2` + `P4.2.7` Complete — `2026-12-07`):** Project CRUD (`GET`/`POST`/`PATCH`) and Migration `000009` source management (`GET`/`POST`/`PATCH` on `/api/projects/[projectId]/sources` via `create_project_source` and project-scoped `update_project_source` RPCs) are implemented, wired into `ProjectWorkspaceShell`, and verified against repository tests, typecheck, lint, and production build (with live PG 17 RPC verification recorded in `P4.2.6`).

1. **Objective:**
   Implement `GET/POST/PATCH` CRUD for `projects` and read/write source management (`project_sources`) in `src/services/project.service.ts` and `src/app/api/projects/**`, obeying RLS isolation, Migration `000009` RPC security/provenance rules, and archive lifecycle rules.

2. **Files changed / involved:**
   - `src/types/database.ts`, `src/types/domain.ts`, `src/services/types.ts`
   - `src/services/project.service.ts`
   - `src/app/api/projects/route.ts`
   - `src/app/api/projects/[projectId]/route.ts`
   - `src/app/api/projects/[projectId]/sources/route.ts`
   - `src/lib/validation/project.ts`, `src/lib/validation/source-normalization.ts`
   - `src/app/(workspace)/projects/page.tsx`
   - `src/app/(workspace)/projects/[projectId]/page.tsx`
   - `src/components/projects/project-form.tsx`, `src/components/projects/project-workspace-shell.tsx`, `src/components/projects/source-helpers.ts`

3. **Dependencies:**
   - `P4.1`

4. **Database operations:**
   - `GET /api/projects`: Query `projects` filtered by `owner_id = auth.uid()` (via RLS + explicit filter), optional `projectId`, `status`, sorted descending by `updated_at` / `created_at`, using `page` and `pageSize` pagination (`range`).
   - `POST /api/projects`: Insert into `projects` (with `owner_id = user.id`, initial `status = 'draft'`).
   - `GET /api/projects/[projectId]`: Select owned project + associated `project_sources` summary/rows. Return `404` if missing or unowned.
   - `PATCH /api/projects/[projectId]`: Update editable project fields (`name`, `clientName`, `summary`, `rawInputText`, or archival `status = 'archived'` — see Unresolved Decisions regarding `status` / `readiness_score` guard). Note: `src/app/api/projects/[projectId]/route.ts` implements `GET` and `PATCH` only (no `DELETE` handler exists), and `authenticated` holds `SELECT, INSERT, UPDATE` only (no `DELETE` privilege on `projects`).
   - `GET /api/projects/[projectId]/sources`: Select saved `project_sources` rows for an owned project (`SELECT` is granted under RLS).
   - `POST /api/projects/[projectId]/sources` (**Completed in `P4.2.7` via Migration `000009`**): Validates & outer-trims input cleanly, delegates capacity (`10` sources / `180,000` chars) and deduplication to `supabase.rpc("create_project_source", ...)`, and returns `201` (`meta.replayed: false`) for newly created rows or `200` (`meta.replayed: true`) for idempotent replays.
   - `PATCH /api/projects/[projectId]/sources` (**Completed in `P4.2.7` via Migration `000009`**): Verifies `(sourceId, projectId, ownerId)` ownership scope, rejects empty updates, passes only changed normalized fields to `supabase.rpc("update_project_source", ...)`, and enforces archived-project and analysis/evidence provenance immutability (`409 CONFLICT`).

5. **API contracts:**
   - `GET /api/projects` extracts `projectId`, `status`, `page`, and `pageSize` from `url.searchParams` via `projectQuerySchema` and passes them to `src/services/project.service.ts`.
   - `POST /api/projects` returns `201` with mapped domain `Project`.
   - `GET/PATCH /api/projects/[projectId]` enforce route `projectId` UUID validation and domain `Project` response format (`PATCH` supports archiving via `status = 'archived'`).
   - `POST/PATCH /api/projects/[projectId]/sources` implement source creation (`201` / `200` `meta.replayed: true`) and partial updates (`200`) with centralized DB error translation (`400`/`401`/`403`/`404`/`409`/`422`/`503`).

6. **Acceptance criteria:**
   - Authenticated user can list, filter, paginate, create, inspect, update, and archive owned projects.
   - Authenticated developer can add, view, and update eligible client instruction sources via `create_project_source` and `update_project_source` RPCs (`201` created, `200` replay with `meta.replayed: true`, `200` partial update) while respecting archived/provenance immutability (`409 CONFLICT`) and cross-project scoping (`404 NOT_FOUND`).
   - Workspace `/projects` and `ProjectWorkspaceShell` persist, upsert, inspect, and update projects and sources cleanly without duplicates or page reloads.

7. **Unit tests:**
   - Row-to-domain mapper tests for `projects` and `project_sources`.
   - Route handler tests with mocked service verifying `projectQuerySchema` filters reach `ProjectService.listProjects`.
   - Service, normalization, API route, and UI source-upsert tests covering `create_project_source`, `update_project_source`, full-capacity replay, provenance immutability, cross-project scoping, and RPC outage/unexpected-payload handling.

8. **Integration tests:**
   - Live Migration `000009` DB behavioral/concurrency verification completed on `ubgompdlvsubvhatafao` (`P4.2.6`); mocked HTTP/RPC integration tests in `tests/integration/api-routes.test.ts` and `tests/unit/project-service.test.ts` (`P4.2.7`).

9. **Security tests:**
   - Cross-user `GET`, `PATCH` on another user's `projectId` returns `404 NOT_FOUND`; `POST` cannot spoof `owner_id` for another user; direct `DELETE` by `authenticated` is denied (`42501`); cross-project `sourceId` mutation returns `404 NOT_FOUND`.

10. **Risks:**
    - `projects` `UPDATE` policy permits authenticated updates to columns unless restricted; accidental route acceptance of `readinessScore` in `PATCH` would desync readiness state unless explicitly excluded from `updateProjectInputSchema` and service update allowlist.
    - Resolved in `P4.2.6` / `P4.2.7`: standalone `public.project_sources` writes (`POST`/`PATCH`) now execute exclusively through Migration `000009` `SECURITY DEFINER` RPCs (`create_project_source`, `update_project_source`) under authenticated SSR JWTs with zero direct table DML or `service_role` access.

11. **Definition of done:**
    - **Completed (`P4.2` + `P4.2.7`):** All `projects` and `project_sources` endpoints, validations, UI workflows, and documentation pass `npm run verify`, `npm run build`, and `git diff --check`.

---

### Milestone P4.3: Analysis Run Lifecycle & Idempotency

- **Estimated Complexity:** High
- **Status (`P4.3` Complete — `2026-12-07`):** Implemented `SupabaseAnalysisRunService` (`src/services/analysis-run.service.ts`), `selectedSourcesAnalysisRequestSchema` (`sourceIds` selection), canonical source hashing without `contentHash`, active-lease idempotency replay handling, multi-source lease heartbeats, fenced completion/failure wrappers, and `POST /api/analysis` entrypoint (`src/app/api/analysis/route.ts`) without calling Gemini yet (`P4.4`). Verified cleanly via `npm run verify`, `npm run build`, and mocked unit/API integration tests (with live DB RPC verification of `000008` already completed prior to Phase 4).

1. **Objective:**
   Implement the transactional claim, input normalization, deterministic request hashing, idempotent replay, lease renewal, and failure-compensation wrapper around `POST /api/analysis` prior to plugging in full AI calls.

2. **Files changed:**
   - `src/app/api/analysis/route.ts`
   - `src/services/analysis-run.service.ts`, `src/services/types.ts`, `src/services/index.ts`
   - `src/lib/validation/ai-analysis.ts`
   - `src/types/domain.ts`
   - `tests/unit/analysis-run-service.test.ts`, `tests/unit/contracts.test.ts`, `tests/integration/api-routes.test.ts`

3. **Dependencies:**
   - `P4.1`, `P4.2`

4. **Database operations:**
   - Call `claim_analysis_run(p_project_id, p_idempotency_key, p_request_hash, p_reanalysis_mode, p_model_name, p_prompt_versions, p_sources, p_lease_seconds)` (default `150s` clamped `30..1800`):
     - Support single inline source, multi-source inline array (`1..10`), and saved `sourceIds` selection (pre-verified for `(projectId, ownerId)` scope, limits, and case-colliding labels via `project_sources` `SELECT`).
     - Compute canonical sorted JSON SHA-256 `p_request_hash` covering `projectId`, `reanalysisMode`, and outer-trimmed `sources` (omitting `contentHash`).
     - Handle newly claimed runs (`replayed: false`), completed replays (`replayed: true`), and active-lease `[CONFLICT]` exceptions from `000008` by reading the RLS-scoped `analysis_runs` + `analysis_run_sources` row cleanly (returning `outcome: "already_running"` without leaking `claimToken`).
   - Call `renew_analysis_run_lease(p_run_id, p_claim_token, p_attempt_number, p_extend_seconds)` via `createProcessingHeartbeat()` both between stages and inside multi-source processing loops whenever remaining lease falls within `45s` (`270s` hard execution wall-clock limit).
   - Provide fenced `completeRun()` (`complete_analysis_run_persistence`) and sanitized `failRun()` (`fail_analysis_run`, resetting `'analyzing' -> 'draft'` when no completed run exists).

5. **API contracts:**
   - Require `Idempotency-Key` header via `parseRequiredIdempotencyKeyHeader`.
   - Support single-source, multi-source inline, and saved `sourceIds` payloads accepted by `runAnalysisPayloadSchema`.
   - Return `201 Created` (`outcome: "claimed"`, `meta.replayed: false`) for new/reclaimed claims, `200 OK` (`outcome: "already_running"` or `"completed"`, `meta.replayed: true`) for replays without exposing internal `claimToken`, and `409 CONFLICT` on idempotency hash mismatch, archived project, or stale fence.

6. **Acceptance criteria:**
   - Identical `Idempotency-Key` + identical normalized payload returns `meta.replayed = true` (`already_running` or `completed`) without invoking AI or starting a duplicate worker / duplicating `analysis_runs`.
   - Identical `Idempotency-Key` + different payload returns `409 CONFLICT`.
   - Expired lease on `'running'` or `'failed'` attempt is cleanly reclaimed with incremented `attemptNumber` and fresh `claimToken`.
   - Simulated post-claim failure reliably marks run `failed` via `fail_analysis_run` with sanitized message using active `claimToken` and `attemptNumber`, while stale workers fail fenced (`409` or `markedFailed: false`).

7. **Unit tests:**
   - Dedicated `tests/unit/analysis-run-service.test.ts` testing canonical normalization, SHA-256 `requestHash`, concurrent identical vs distinct keys, multi-source lease heartbeats, hard execution limit, stale-token fencing across renew/complete/fail, secret sanitization, cross-project `sourceIds`, case-colliding labels, DB outage (`503`), and zero `service_role`/direct table mutations (mocked RPC client).

8. **Integration tests:**
   - Mocked route integration tests in `tests/integration/api-routes.test.ts` and `tests/unit/analysis-run-service.test.ts` verifying `201` claim, `200` `already_running`, `200` `completed`, `400`, `401`, `404`, `409`, `413`, and `503` envelopes with `x-request-id`. Live `ubgompdlvsubvhatafao` concurrent/lease race execution remains scheduled cleanly in `P4.11`.

9. **Security tests:**
   - Cross-user `projectId` / `sourceIds` and cross-project `sourceIds` return `404 NOT_FOUND` before claiming; HTTP responses omit internal `claimToken`; zero `createSupabaseAdminClient()` usage; failure logs scrub API keys, JWTs, and raw brief text.

10. **Risks & Observed DB Gaps:**
    - Canonical JSON serialization instability is eliminated via deterministic key ordering before SHA-256.
    - Note for future optional DB optimization (no migration required now): deployed `000008` `claim_analysis_run()` raises `[CONFLICT]` on an active valid lease rather than returning `{ replayed: true, status: "running" }` directly in one RPC, requiring one RLS `SELECT` read-back in `resolveExistingActiveRun()`, and `claim_analysis_run()` direct-RPC whitespace/contentHash hardening remains queued separately as documented in the Migration `000009` review.

11. **Definition of done:**
    - **Completed (`P4.3`):** Service, `POST /api/analysis` route, validation, concurrency/fencing tests, API docs, `npm run verify`, `npm run build`, and `git diff --check` all pass cleanly.

---

### Milestones P4.4 & P4.5 (Implemented Combined): AI Orchestration Integration & Atomic Persistence

> **Authorized Combined Milestone Note:** Because deployed PostgreSQL RPC `complete_analysis_run_persistence()` executes run completion (`status = 'completed'`), requirement/evidence/missing-info/clarification persistence, optional `supersede_pending_requirements`, and project status transition in one indivisible transaction, `P4.4` and `P4.5` were authorized and implemented together as one cohesive milestone (`src/services/analysis-orchestration.service.ts`, `src/services/analysis-persistence.ts`, `src/services/analysis-run.service.ts`, `src/services/ai/*`, `src/app/api/analysis/route.ts`, `src/components/projects/project-workspace-shell.tsx`).

### Milestone P4.4: AI Orchestration Integration (Completed with P4.5)

- **Estimated Complexity:** Very High

1. **Objective:**
   Connect the Phase 2 AI pipeline (`src/lib/ai/analyze-requirements.ts`) and `src/services/ai/*` stage services to the claimed run context from `P4.3`, adding stage progress lease heartbeats and deterministic failure mapping.

2. **Files likely to change:**
   - `src/services/ai/extraction.service.ts`
   - `src/services/ai/classification.service.ts`
   - `src/services/ai/missing-info.service.ts`
   - `src/services/types.ts`
   - `src/services/index.ts`
   - `src/lib/ai/analyze-requirements.ts`
   - `src/app/api/analysis/route.ts`

3. **Dependencies:**
   - `P4.3`

4. **Database operations:**
   - Pass `projectName`, `projectSummary`, and claimed `sources[]` (carrying server-issued `analysisRunSourceId` and `projectSourceId` mapped by `sourceTempKey`) into AI orchestration without re-reading raw request payloads inconsistently.
   - Invoke `renew_analysis_run_lease(runId, claimToken, attemptNumber)` between Stage A (Extraction), Stage B (Classification / Multi-source Reconciliation), and Stage C (Missing-Info & Scoring).
   - On `GeminiError` or AI invariant failure (`DomainInvariantError`), call `fail_analysis_run` with sanitized error code/message before returning `502`/`503`/`504`/`422`.

5. **API contracts:**
   - Resolve mismatch in `RequirementExtractionService.extract()` (`src/services/types.ts`): align service interface with multi-source `AnalyzeRequirementsInput` / `AnalyzeRequirementsResult` and pass prompt versions + model name back for `claim_analysis_run`.
   - Enforce bounded execution / timeout strategy (see Unresolved Decisions on serverless execution budget for multi-source runs).

6. **Acceptance criteria:**
   - Stage services (`extraction`, `classification`, `missing-info`) delegate cleanly to `analyzeRequirements()` / AI stage functions without duplicating prompts or grounding logic.
   - Grounding verification (`verifyExactExcerptInSources`), deterministic importance scoring (`computeImportanceScore`), and prompt/model metadata execute identically to standalone AI evaluation.
   - Mid-run Gemini timeout triggers `fail_analysis_run` cleanly and returns `504` (or `503`/`502` via `handleGeminiError`).
   - Lease heartbeat keeps `lease_expires_at` ahead of active processing, and a fenced worker stops cleanly if `renew_analysis_run_lease` raises `[CONFLICT]`.

7. **Unit tests:**
   - Mocked Gemini client tests verifying Stage A/B/C -> lease renewal invocation sequence.
   - Failure-injection tests verifying `GeminiError` (`timeout`, `rate_limit`, `invalid_json`, `config`) triggers `fail_analysis_run` with sanitized messages and correct HTTP status codes.
   - Prompt-version metadata propagation test ensuring `p_model_name` & `p_prompt_versions` match `src/prompts/*`.

8. **Integration tests:**
   - End-to-end execution with mocked or live Gemini (`GEMINI_API_KEY`) using a claimed run on `ubgompdlvsubvhatafao`, confirming lease renewal timestamps advance and provenance IDs bind cleanly.

9. **Security tests:**
   - Verify raw `GEMINI_API_KEY`, prompt system contents, and third-party stack traces never appear in `fail_analysis_run.p_error_message` or API responses.
   - Verify fenced worker (simulated expired/reclaimed token) aborts before calling persistence.

10. **Risks:**
    - Sequential `N + 2` Gemini calls up to 10 sources (`~360s` worst-case timeout budget) can exceed default Next.js serverless function execution timeouts unless bounded or moved to async workers (flagged in Unresolved Decisions).

11. **Definition of done:**
    - AI service stubs completely replaced, `analyzeRequirements()` integrates seamlessly with claimed run context, lease heartbeats and failure compensation pass automated tests.

---

### Milestone P4.5: Atomic Requirement & Evidence Persistence

- **Estimated Complexity:** Very High

1. **Objective:**
   Map `AnalyzeRequirementsResult` into the exact `complete_analysis_run_persistence` JSONB contract, execute atomic persistence, hydrate full persisted entities (for UI & API consumers), handle `replayed === true` responses consistently, and fix `ProjectWorkspaceShell.handleRunAnalysis()`.

2. **Files likely to change:**
   - `src/app/api/analysis/route.ts`
   - `src/services/ai/*`
   - `src/services/requirement.service.ts` (hydration helpers)
   - `src/services/clarification.service.ts` (hydration helpers)
   - `src/lib/ai/analyze-requirements.ts` (or dedicated persistence mapper)
   - `src/components/projects/project-workspace-shell.tsx`

3. **Dependencies:**
   - `P4.4`

4. **Database operations:**
   - Transform `AnalyzeRequirementsResult` into `complete_analysis_run_persistence(p_run_id, p_claim_token, p_attempt_number, p_analysis_summary, p_requirements, p_missing_decisions, p_clarification_questions)`:
     - Join each `result.requirements` entry with its matching item in `result.structuredOutput.confirmedRequirements` or `result.structuredOutput.unclearRequirements` by `tempKey` so `factorRationales` and `ambiguityNotes` are populated completely.
     - Serialize `weightedScore: req.importance.weightedScore` and `importanceRationale: req.importance.rationale` matching SQL RPC expectations.
     - Attach resolved `analysisRunId`, `analysisRunSourceId`, `projectSourceId`, `sourceTempKey`, `sourceType`, `sourceLabel`, `excerpt`, `locationHint`, `confidenceNote`, and offsets per `evidence[]` item.
     - Ensure `p_missing_decisions` carries `tempKey`, `title`, `description`, `impactSummary`, `severity`, `relatedRequirementTempKeys`, and `suggestedQuestion` (matching `000006` `complete_analysis_run_persistence` JSONB extraction keys), and `p_clarification_questions` carries `tempKey`, `question`, `context`, `recipientRole`, `targetMissingDecisionTempKey`, and `targetRequirementTempKey`.
   - Re-analysis in `'supersede_pending'` mode triggers internal `supersede_pending_requirements(project_id, p_run_id)` inside the same transaction, leaving `'approved'` and `'rejected'` requirements untouched.
   - Hydrate persisted entities (`requirements` + `requirement_evidence` + linked `clarification_questions`, `missing_information`, `clarification_questions`, `analysis_runs`) for API return and replay consistency.

5. **API contracts:**
   - `POST /api/analysis` returns the completed analysis envelope (with real server-allocated `REQ-###` codes, persisted IDs, superseded IDs, and `meta.replayed` flag).
   - Ensure `replayed === true` responses return an equivalent payload shape to initial `200` runs (see Unresolved Decisions on hydrating persisted entities vs summary-only replay).
   - Fix `ProjectWorkspaceShell.handleRunAnalysis()` (`src/components/projects/project-workspace-shell.tsx`) so `response.ok && payload.ok` enters the happy path instead of falling into the `"Analysis endpoint returned HTTP 200."` error branch.

6. **Acceptance criteria:**
   - Zero partial writes when any requirement, evidence, missing decision, or question violates DB invariants (entire persistence rolls back atomically).
   - Server allocates monotonic `REQ-001`, `REQ-002`, ... codes; subsequent `'append'` and `'supersede_pending'` re-analyses advance beyond max existing `REQ-###` without code collisions.
   - All newly persisted requirements enter with `approvalStatus = 'pending'`.
   - `factorRationales` and `ambiguityNotes` from AI structured output appear in persisted PostgreSQL `requirements` rows (`0` silently dropped fields).
   - `supersede_pending` marks only prior `'pending'` and `'needs_revision'` requirements `'superseded'`, preserving `'approved'` and `'rejected'`.
   - Projects transition from `'draft'`/`'analyzing'`/`'ready'` to `'in_review'`.

7. **Unit tests:**
   - Exhaustive payload mapper tests verifying `tempKey` join for `factorRationales` + `ambiguityNotes`, `weightedScore`/`importanceRationale` flattening, `evidence[]` snapshot bindings, and `missingDecisions` / `clarificationQuestions` temp-key links.
   - `ProjectWorkspaceShell.handleRunAnalysis()` component test verifying `HTTP 200` `{ ok: true }` handling.

8. **Integration tests:**
   - Live `complete_analysis_run_persistence` run against `ubgompdlvsubvhatafao` confirming persisted counts, monotonic `REQ-###` codes across 2 consecutive runs, `'append'` vs `'supersede_pending'` behavior preserving an `'approved'` requirement, and project status `'in_review'`.
   - Poisoned-payload rollback test verifying zero orphan rows created on SQL validation failure.

9. **Security tests:**
   - Verify direct client/route call to `public.supersede_pending_requirements` remains revoked/rejected and only runs internally via `complete_analysis_run_persistence`.
   - Verify cross-source spoofing in `evidence[].projectSourceId` fails trigger `enforce_requirement_evidence_provenance`.
   - Verify `complete_analysis_run_persistence` rejects stale/wrong `claimToken` (`[CONFLICT]`).

10. **Risks:**
    - Any mismatch between TypeScript `tempKey` matching (`confirmedRequirements` vs `unclearRequirements`) and AI extraction output structure could leave `factorRationales` empty (`NOT VALID` check or incomplete rationale data); enforce non-null schema assertion prior to RPC call.

11. **Definition of done:**
    - Full `POST /api/analysis` pipeline runs end-to-end against Supabase, persists atomic grounded requirements/questions, and displays correctly in `ProjectWorkspaceShell`.

---

### Milestone P4.6 (Implemented MVP): Requirement Review, Editing & Approval Workflow

> **MVP-First Implementation Scope:** Delivered complete developer-controlled requirement inspection, source evidence expansion, title/description editing (preserving provenance and resetting `'approved' -> 'pending'` on material edits via `update_requirement_details`), status organization (`pending`, `needs_revision`, `approved`, `rejected`, collapsible `superseded` history), and review decisions (`approve`, `needs_revision`, `reject`, optional `clearNotes` via `review_requirement_approval`) inside [`ProjectWorkspaceShell`](../../src/components/projects/project-workspace-shell.tsx), [`RequirementCard`](../../src/components/requirements/RequirementCard.tsx), [`ApprovalActions`](../../src/components/requirements/ApprovalActions.tsx), [`SupabaseRequirementService`](../../src/services/requirement.service.ts), and [`src/app/api/requirements/route.ts`](../../src/app/api/requirements/route.ts). Standalone manual requirement creation (`POST /api/requirements`), manual evidence addition, bulk approval, and client portal review remain intentionally deferred under the MVP-First Development Policy.

### Milestone P4.6: Requirement Review, Manual Creation, Editing & Evidence Workflow (MVP Complete)

- **Estimated Complexity:** High

1. **Objective:**
   Implement `src/services/requirement.service.ts` and `src/app/api/requirements/route.ts` (plus any manual creation/edit/evidence routes) supporting requirement listing with hydrated evidence/clarifications, developer approval workflow, manual requirement creation, edits with material-edit approval reset, and adding client-instruction evidence.

2. **Files likely to change:**
   - `src/services/requirement.service.ts`
   - `src/services/types.ts`
   - `src/app/api/requirements/route.ts` (and optionally a new `[requirementId]` sub-route under `src/app/api/requirements/` if RESTful sub-routes are chosen)
   - `src/lib/validation/requirement.ts`
   - `src/components/requirements/ApprovalActions.tsx`
   - `src/app/(workspace)/projects/[projectId]/page.tsx`

3. **Dependencies:**
   - `P4.1`, `P4.5`

4. **Database operations:**
   - `GET /api/requirements?projectId=...`: Query `requirements` ordered by `weighted_score` / `code` (respecting optional status/classification/band filters and pagination), hydrating `requirement_evidence[]` and `clarificationIds[]` from `clarification_questions.associated_requirement_ids`.
   - Approval (`PATCH`): Call `review_requirement_approval(p_requirement_id, p_approval_status, p_reviewer_notes, p_clear_notes)` (`'approved' | 'rejected' | 'needs_revision'`; `'superseded'` blocked with `[CONFLICT]`).
   - Manual Create: Call `create_requirement_with_evidence` (allocates `REQ-###` server-side; inserts initial `requirement_evidence` atomically).
   - Manual Edit: Call `update_requirement_details` (trigger `enforce_requirement_lifecycle_invariants` automatically resets `approved -> pending` and clears `approved_by`/`approved_at` on `title`, `description`, `category`, or `classification` changes).
   - Add Client-Instruction Evidence: Call `add_client_instruction_evidence`.

5. **API contracts:**
   - Reconcile `createRequirementInputSchema` with server-allocated `REQ-###` (`code` optional/removed from required input) and add `factorRationales` / `ambiguityNotes`.
   - Reconcile `requirementApprovalActionSchema` with `p_clear_notes` boolean (`clearNotes?: boolean`).
   - Expose manual creation, detail edit, and client-instruction evidence actions (route shape finalized in Unresolved Decisions).

6. **Acceptance criteria:**
   - Requirements returned from `GET /api/requirements` contain complete hydrated `evidence[]` and `clarificationIds[]`.
   - `ApprovalActions` approves, marks `needs_revision`, or rejects requirements and clears/updates `reviewerNotes` reliably.
   - Attempting to approve/reject a `'superseded'` requirement returns `409 CONFLICT`.
   - Editing `title`, `description`, `category`, or `classification` of an `'approved'` requirement resets `approvalStatus` back to `'pending'`.
   - Manual requirement creation generates the next sequential `REQ-###` code with at least one verified `requirement_evidence` row.

7. **Unit tests:**
   - Zod schema validation tests for approval action (including `clearNotes`), manual create/edit inputs, and client-instruction evidence inputs.
   - Domain hydration mapper tests assembling `Requirement` (`importance`, `evidence[]`, `clarificationIds[]`).

8. **Integration tests:**
   - Live Supabase tests for all 4 requirement RPCs (`review_requirement_approval`, `create_requirement_with_evidence`, `update_requirement_details`, `add_client_instruction_evidence`), verifying trigger reset of `'approved' -> 'pending'` upon material edit and `[CONFLICT]` on `'superseded'` approval attempt.

9. **Security tests:**
   - Confirm direct client `INSERT`/`UPDATE`/`DELETE` on `requirements` fails (table is `SELECT`-only for `authenticated`).
   - Confirm cross-user requirement ID yields `404 NOT_FOUND` on all requirement RPCs and queries.

10. **Risks:**
    - UI stale-state bug if UI optimistically keeps `'approved'` badge after `update_requirement_details` triggers a server-side reset to `'pending'`; route must return authoritative DB row and UI must replace local row state from response.

11. **Definition of done:**
    - All requirement read/create/edit/review/evidence flows verified in unit, integration, and security tests; `ApprovalActions` connected to real API responses.

---

### Milestone P4.7 (Implemented MVP): Missing-Info & Clarification Workflow

- **Estimated Complexity:** High
- **MVP Implementation Status:** Completed under the MVP-First Development Policy across `src/lib/validation/clarification.ts`, `src/services/clarification.service.ts`, `src/services/types.ts`, `src/app/api/clarifications/route.ts`, `src/components/clarifications/*`, `src/components/requirements/MissingInformationCard.tsx`, and the `Clarifications` tab inside `src/components/projects/project-workspace-shell.tsx` (`ClarificationCard`, question drafting/editing, manual external send marking, manual client response recording in `pending_review`, atomic review decisions via `review_clarification_response_atomic`, and optional explicit-target requirement evidence linking without auto-approving requirements or contacting external clients directly). Remaining tests (e.g., live trigger smoke checks against remote Supabase) are deferred to `P4.11` end-to-end verification unless separately executed.

1. **Objective:**
   Implement `src/services/clarification.service.ts` and `src/app/api/clarifications/route.ts` supporting full hydration of missing information + questions + responses, question lifecycle transitions (`draft -> sent`), missing-info dismissal/resolution, client response creation (`pending_review`), and atomic developer review promoting approved responses into grounded requirement evidence.

2. **Files changed:**
   - `src/lib/validation/clarification.ts`
   - `src/services/types.ts`
   - `src/services/clarification.service.ts`
   - `src/app/api/clarifications/route.ts`
   - `src/components/clarifications/clarification-helpers.ts`
   - `src/components/clarifications/ClarificationCard.tsx`
   - `src/components/requirements/MissingInformationCard.tsx`
   - `src/components/projects/project-workspace-shell.tsx`
   - `tests/unit/clarification-workflow.test.ts`
   - `tests/integration/api-routes.test.ts`

3. **Dependencies:**
   - `P4.5`, `P4.6`

4. **Database operations:**
   - `GET /api/clarifications?projectId=...`: Query `missing_information`, `missing_information_requirements`, `clarification_questions`, and `clarification_responses` for owned project; populate `MissingInformation.clarificationQuestionId`, `affectedRequirementIds[]`, and `ClarificationQuestion.responses[]`.
   - `POST /api/clarifications`: Insert new `clarification_responses` row (`review_status = 'pending_review'`, empty `evidence_target_requirement_ids`, null review metadata — strictly enforced by `enforce_clarification_response_lifecycle` trigger).
   - `PATCH /api/clarifications` (Response Review): Invoke `review_clarification_response_atomic` with `p_evidence_target_requirement_ids` (`'approved' | 'rejected' | 'needs_followup'`). When `'approved'`, resolves linked `missing_information` to `'resolved'` and attaches `clarification` evidence ONLY to explicit non-rejected, non-superseded target requirements; handles idempotent terminal replay cleanly and raises `[CONFLICT]` on contradictory terminal transitions.
   - Question / Missing-Info Updates: Support updating `clarification_questions` (`status: 'sent'`, `questionText`, `associatedRequirementIds` guarded by `enforce_clarification_question_associations`) and updating `missing_information` (`status: 'dismissed' | 'resolved' | 'open'`) + `missing_information_requirements`.

5. **API contracts:**
   - Reconcile `GET /api/clarifications` payload shape (missing info items + questions + responses with hydrated foreign keys).
   - Reconcile `PATCH /api/clarifications` schema to distinguish response atomic review vs question `'sent'` / edit vs missing-info `'dismissed'` mutations (exact schema/sub-route shape tracked in Unresolved Decisions).

6. **Acceptance criteria:**
   - Creating a client response always enters `pending_review` and cannot attach requirement evidence or self-approve.
   - Approving a response via `review_clarification_response_atomic` resolves linked missing info and creates `clarification` evidence solely on explicit target active requirements (`pending` / `needs_revision` / `approved`), never on `'rejected'` or `'superseded'` requirements.
   - Repeating the exact same terminal `'approved'` or `'rejected'` decision replays idempotently; flipping `'approved' -> 'rejected'` (or unapproving once evidence exists) returns `409 CONFLICT`.
   - Marking a clarification question `'sent'` or dismissing a missing-info item updates project clarification counts accurately.

7. **Unit tests:**
   - Hydration assembly tests mapping `missing_information`, `missing_information_requirements`, `clarification_questions`, and `clarification_responses`.
   - Input validation tests rejecting client-supplied `reviewStatus` / `evidenceTargetRequirementIds` on `POST` creation.

8. **Integration tests:**
   - Live Supabase test sequence: create response (`pending_review`) -> fail direct unapproved evidence insert -> reject attaching evidence to `'rejected'`/`'superseded'` req -> approve via `review_clarification_response_atomic` -> verify linked `missing_information` transitions to `'resolved'`, evidence created only on explicit targets, terminal replay succeeds, terminal flip yields `409 CONFLICT`.

9. **Security tests:**
   - Verify trigger `enforce_clarification_response_lifecycle` prevents forged `approved` inserts on `POST`.
   - Verify trigger `enforce_clarification_question_associations` blocks cross-project or `NULL` requirement UUIDs.
   - Verify cross-user access to `clarifications` yields `404 NOT_FOUND`.

10. **Risks:**
    - Sending a clarification response before a requirement exists or after its target requirement becomes `'superseded'` during re-analysis; validate active targets cleanly in UI and handle `409`/`422` errors gracefully.

11. **Definition of done:**
    - Complete clarification loop (`open missing info -> question sent -> client response -> atomic developer approval -> grounded evidence`) verified across unit, integration, security, and `/clarifications` UI tests.

---

### Milestone P4.8 (Implemented MVP): Editable Project Brief Generation & Versioning

- **Estimated Complexity:** Medium
- **MVP Implementation Status:** Completed under the MVP-First Development Policy across `src/lib/validation/brief.ts`, `src/services/brief.service.ts`, `src/services/types.ts`, `src/app/api/brief/route.ts`, `src/components/brief/*`, and the `Brief` tab inside `src/components/projects/project-workspace-shell.tsx` (deterministic 11-topic brief assembly without secondary AI calls, approved-requirement & accepted-clarification provenance filtering, unresolved risk separation, section-level editing via `update_requirement_brief_section`, explicit regeneration confirmation creating sequential versions via `create_requirement_brief_version`, and Decision `D13` `'finalized'` immutability). Live Supabase RPC smoke tests remain scheduled for `P4.11`.

1. **Objective:**
   Implement `src/services/brief.service.ts` and `src/app/api/brief/route.ts` to read latest/versioned requirement briefs (`public.requirement_briefs`), assemble deterministic brief snapshots strictly from `'approved'` requirements (with controlled unresolved-blocker handling), create immutable new brief versions atomically, and update section content and brief status.

2. **Files changed:**
   - `src/lib/validation/brief.ts`
   - `src/services/types.ts`
   - `src/services/brief.service.ts`
   - `src/app/api/brief/route.ts`
   - `src/components/brief/brief-helpers.ts`
   - `src/components/brief/BriefSection.tsx`
   - `src/components/projects/project-workspace-shell.tsx`
   - `tests/unit/brief-workflow.test.ts`
   - `tests/integration/api-routes.test.ts`

3. **Dependencies:**
   - `P4.6`, `P4.7` (also uses approved clarification context)

4. **Database operations:**
   - `GET /api/brief?projectId=...`: Query `requirement_briefs` (latest `version`) with its `sections` (`jsonb` array matching `briefSectionSchema`: `id`, `key`, `title`, `content`, `order`, `sourceRequirementIds`).
   - `POST /api/brief`:
     - Verify approved requirements exist and check open `missing_information` / `pending_review` clarifications against `includeUnresolvedBlockers` gate (see Unresolved Decisions on enforcement rule).
     - Assemble structured sections strictly filtering to `approval_status = 'approved'` requirements + resolved/approved context (never leaking `'pending'`, `'rejected'`, `'superseded'`, or unapproved clarification text).
     - Invoke `create_requirement_brief_version` RPC to allocate sequential `version` and persist `requirement_briefs` (with UUID section `id`s matching `updateBriefSectionInputSchema.sectionId`) atomically.
   - `PATCH /api/brief`: Invoke `update_requirement_brief_section` RPC to update matching section `title`/`content` in `requirement_briefs.sections` and brief-level `status` (`draft | ready_for_review | finalized`).

5. **API contracts:**
   - Reconcile `BriefService.generateBrief` signature so `includeUnresolvedBlockers` from `generateBriefInputSchema` is passed through instead of silently dropped.
   - Add `status` (`draft | ready_for_review | finalized`) to `updateBriefSectionInputSchema` and `PATCH /api/brief` payload.

6. **Acceptance criteria:**
   - Brief generation excludes `'pending'`, `'needs_revision'`, `'rejected'`, and `'superseded'` requirements and excludes unapproved clarification responses.
   - Repeated brief generation creates monotonic immutable versions (`v1`, `v2`, ...) preserving historical versions.
   - Updating section text/title and brief status updates `requirement_briefs` atomically and respects `'finalized'` / domain status rules.

7. **Unit tests:**
   - Section builder tests confirming zero non-approved requirements enter generated brief markdown/sections.
   - Schema tests verifying `includeUnresolvedBlockers` and brief `status` validation.

8. **Integration tests:**
   - Live Supabase tests verifying `create_requirement_brief_version` sequential versioning (`v1`, `v2`) and `update_requirement_brief_section` updates on `ubgompdlvsubvhatafao`.

9. **Security tests:**
   - Confirm direct `INSERT`/`UPDATE` into `requirement_briefs` is rejected (`42501`, RPC-only mutations); cross-tenant read/mutate returns `404 NOT_FOUND`.

10. **Risks:**
    - If a brief section references a requirement later materially edited (`approved -> pending`), persisted briefs represent point-in-time snapshots while UI should flag when approved requirements changed since `generatedAt`.

11. **Definition of done:**
    - Brief generation, versioning, and section updates verified end-to-end with strict approved-only filtering.

---

### Milestone P4.9: Checklist & Task Generation

- **Estimated Complexity:** Medium

1. **Objective:**
   Implement `src/services/checklist.service.ts` and `src/app/api/tasks/route.ts` to list, generate/create, and update execution `checklist_tasks` strictly bound to `'approved'` requirements, reconciling missing `importanceScore` and `dueDate` validations.

2. **Files likely to change:**
   - `src/services/checklist.service.ts`
   - `src/services/types.ts`
   - `src/app/api/tasks/route.ts`
   - `src/lib/validation/checklist.ts`
   - `src/components/checklist/ReadinessPanel.tsx`
   - `src/app/(workspace)/projects/[projectId]/page.tsx`

3. **Dependencies:**
   - `P4.6`

4. **Database operations:**
   - `GET /api/tasks?projectId=...`: Query `checklist_tasks` for owned project, sorted by priority/importance/sort order, including joined requirement `code`/`title`/`weighted_score`.
   - `POST /api/tasks`: Create task(s) referencing owned `'approved'` `requirement_id`, providing explicit/derived `importance_score` (`NOT NULL`, `numeric(4,2)`) and validated `due_date` (`YYYY-MM-DD`). DB trigger `enforce_checklist_requirement_approved` rejects non-approved (`pending`, `needs_revision`, `rejected`, `superseded`) requirements.
   - `PATCH /api/tasks`: Update task `status`, `title`, `description`, `priority`, `importance_score`, `assigneeName`, and `dueDate` (`checklist_tasks` columns: `priority`, `assignee_name`, `due_date`, `importance_score`). Note: `updateChecklistTaskInputSchema` does not change `requirementId`.

5. **API contracts:**
   - Reconcile `createChecklistTaskInputSchema`: either require `importanceScore` or derive server-side default from the linked approved requirement's `weighted_score` (tracked in Unresolved Decisions), and validate `dueDate` strictly as `YYYY-MM-DD` calendar date.
   - Support single manual task creation cleanly; clarify whether batch auto-generation from all approved requirements is an option on `POST /api/tasks`.

6. **Acceptance criteria:**
   - Tasks linked to `'approved'` requirements succeed and persist with valid `importance_score`.
   - Creating or updating a task linked to any non-approved requirement returns `422` / `400` from trigger `enforce_checklist_requirement_approved` rather than `500`.
   - Invalid `dueDate` strings fail Zod `400 VALIDATION_ERROR` before hitting PostgreSQL `date` cast errors.

7. **Unit tests:**
   - Validation tests for `YYYY-MM-DD` `dueDate` edge cases (`2026-02-30`, non-ISO strings) and `importanceScore` bounds (`numeric(4,2)`).
   - Checklist service mapping & ordering tests.

8. **Integration tests:**
   - Live Supabase tests creating, updating, and querying `checklist_tasks` against `'approved'` requirements, plus verifying trigger rejection for `'pending'`, `'rejected'`, and `'superseded'` requirements.

9. **Security tests:**
   - Verify attempting to bind a `checklist_task` in Project A to an approved `requirement_id` owned by User B or in Project B fails via `enforce_checklist_requirement_approved` / RLS.

10. **Risks:**
    - If an approved requirement linked to existing `checklist_tasks` undergoes a material edit (`update_requirement_details` resets it to `'pending'`), existing tasks remain in DB unless flagged stale; verify readiness/checklist UI flags or prompts review.

11. **Definition of done (Completed in `P4.9`):**
    - Deterministic approved-only generation (`generate_checklist_tasks_from_approved` RPC in Migration `000011` with `creation_mode` + `uq_checklist_tasks_generated_per_requirement`), manual task creation, task editing/status progression/deletion, stale originating-requirement warnings, UI Checklist tab (`ProjectWorkspaceShell` + `ChecklistTask`), and unit/SQL/API route tests verified cleanly.

---

### Milestone P4.10: Readiness Assessment & Project Lifecycle

- **Estimated Complexity:** Medium

1. **Objective:**
   Implement `src/services/readiness.service.ts` and `src/app/api/readiness/route.ts` combining database metric counts (`compute_project_readiness_metrics`), deterministic rubric scoring (`src/lib/scoring/readiness.ts`), persisted readiness snapshots (`record_readiness_assessment`), and synchronized `projects.status` / `projects.readiness_score` updates.

2. **Files likely to change:**
   - `src/services/readiness.service.ts`
   - `src/services/types.ts`
   - `src/app/api/readiness/route.ts`
   - `src/lib/scoring/readiness.ts`
   - `src/components/checklist/ReadinessPanel.tsx`
   - `src/app/(workspace)/dashboard/page.tsx`
   - `src/app/(workspace)/projects/[projectId]/page.tsx`

3. **Dependencies:**
   - `P4.6`, `P4.7`, `P4.8`, `P4.9` (reads counts from all prior workflow tables)

4. **Database operations:**
   - Invoke `compute_project_readiness_metrics(p_project_id)` returning exact counts: `totalRequirements`, `confirmedRequirements`, `unclearRequirements`, `approvedRequirements`, `openMissingInfoCount`, `pendingClarificationReviewCount`, `checklistTaskCount`, `rejectedRequirements`, `supersededRequirements`.
   - Feed metrics into deterministic scorer (`src/lib/scoring/readiness.ts`) to compute score, status band (`not_ready` / `needs_clarification` / `partially_ready` / `ready`), blockers, and summary.
   - Invoke `record_readiness_assessment` RPC on `POST /api/readiness` to persist a snapshot in `readiness_assessments` and update `projects.readiness_score`.
   - Coordinate project lifecycle transition (e.g., `'in_review' -> 'ready'` when readiness criteria pass — exact read vs write behavior on `GET` and project status update flagged in Unresolved Decisions).

5. **API contracts:**
   - Clarify `GET /api/readiness` (non-mutating: reads latest `readiness_assessments` snapshot + live `compute_project_readiness_metrics` computation) vs `POST /api/readiness` (computes and persists `record_readiness_assessment`, updating `projects.readiness_score`).

6. **Acceptance criteria:**
   - Unapproved requirements, open `missing_information`, and `pending_review`/`needs_followup` clarification responses always register as blockers preventing `'ready'` status.
   - `rejected` and `superseded` requirements are excluded from active denominator counts via `compute_project_readiness_metrics` while remaining visible in audit metrics.
   - `record_readiness_assessment` keeps `projects.readiness_score` synchronized with the latest `readiness_assessments` row.

7. **Unit tests:**
   - Boundary unit tests wiring `compute_project_readiness_metrics` outputs into `src/lib/scoring/readiness.ts` across all blocker states (`openMissingInfoCount > 0`, `pendingClarificationReviewCount > 0`, zero approved requirements, unapproved active requirements).

8. **Integration tests:**
   - Live Supabase tests verifying `compute_project_readiness_metrics` excludes `'rejected'` & `'superseded'` items from active counts, counts `'pending_review'` & `'needs_followup'` responses as blockers, and `record_readiness_assessment` updates `projects.readiness_score`.

9. **Security tests:**
   - Verify direct client `INSERT`/`UPDATE` on `readiness_assessments` is disallowed (`RECORD` must pass through `record_readiness_assessment`).
   - Verify cross-tenant `projectId` returns `404 NOT_FOUND`.

10. **Risks:**
    - Desynchronization between `GET /api/readiness` computed score and `projects.readiness_score` column if `GET` computes fresh metrics dynamically after edits without a `POST` snapshot; UI should indicate whether metrics reflect live state vs last recorded snapshot.

11. **Definition of done (Completed in `P4.10`):**
    - Deterministic 5-dimension evaluation (`evaluateExplainableReadiness`), non-mutating `GET /api/readiness` with snapshot staleness detection, snapshot persistence via `record_readiness_assessment()` on `POST /api/readiness` (`409` archived lockout), readiness-validated project transition to `'ready'` (`PATCH /api/projects/[projectId]`), `ReadinessPanel` UI integration in `ProjectWorkspaceShell`, and full unit + API route tests verified cleanly without requiring any SQL migration.

---

### Milestone P4.11: End-to-End, Security & Failure-Recovery Testing

- **Estimated Complexity:** High

1. **Objective:**
   Build live end-to-end tests covering all 10 user workflows (`W1`–`W10`), automate cross-tenant security/fencing/failure-recovery tests, and verify Playwright browser journeys using unique identifiers and isolated test records without altering retained Phase 3.3.3 synthetic records.

2. **Files likely to change:**
   - `tests/integration/api-routes.test.ts`
   - New or expanded live integration suites under `tests/integration/*`
   - `tests/e2e/app-shell.spec.ts` (and workflow E2E specs under `tests/e2e/*`)
   - Package/test scripts if separate live-DB integration command is needed (after approval)

3. **Dependencies:**
   - `P4.1` through `P4.10` (all runtime routes & UI connected)

4. **Database operations:**
   - **Test Isolation Policy:** The `29` isolated Phase 3.3.3 synthetic records (`2` `@example.test` users, `2` archived projects, `25` child rows) are intentionally retained for now and **must not** be deleted; cleanup is not a prerequisite for Phase 4 integration.
   - New integration and E2E suites generate unique run/user identifiers (`test_<timestamp>_<uuid>`) and run under isolated test users/projects protected by RLS and foreign-key constraints, archiving or cleaning only records created by that specific test run.

5. **API contracts:**
   - Assert every endpoint in `docs/API_CONTRACTS.md` returns valid `apiSuccess` / `apiError` schema envelopes across happy paths and error cases (`400`, `401`, `404`, `409`, `422`, `502`, `503`, `504`).

6. **Acceptance criteria:**
   - All 10 user workflows (`W1`–`W10`) pass end-to-end against `ubgompdlvsubvhatafao`.
   - Replay idempotency returns `meta.replayed = true` with identical business payload and zero duplicate DB writes.
   - Lease expiration reclaim increments `attemptNumber` and fences old `claimToken` cleanly.
   - Mid-run Gemini failure executes `fail_analysis_run` and restores project from `'analyzing'` to `'draft'` when no prior completed runs exist.
   - Cross-tenant probe across every route and RPC yields strictly `404 NOT_FOUND` (zero leaked IDs, titles, or counts).
   - E2E suite runs cleanly under isolated test accounts without interfering with retained Phase 3.3.3 synthetic fixtures.

7. **Unit tests:**
   - Full regression run of all existing Phase 2 AI, grounding, scoring, validation, handler, and service unit tests (`0` failures, `0` skipped assertions).

8. **Integration tests:**
   - Live database integration suite covering two isolated authenticated test users across `/api/projects`, `/api/analysis`, `/api/requirements`, `/api/clarifications`, `/api/brief`, `/api/tasks`, `/api/readiness`.

9. **Security tests:**
   - Cross-user `404` isolation matrix on every endpoint.
   - Direct-write boundary tests (`requirements`, `requirement_evidence`, `analysis_runs`, `readiness_assessments`, `supersede_pending_requirements`).
   - Trigger bypass attempts: unapproved clarification -> evidence, non-approved requirement -> checklist task, `'superseded'` approval transition, material edit without re-approval.

10. **Risks:**
    - Non-atomic test failures could accumulate test artifacts across repeated runs; use isolated unique-prefix test users/projects and archive or clean only newly created test-run records without touching the `29` retained synthetic fixtures.

11. **Definition of done:**
    - Unit, integration, security, and E2E suites pass cleanly with zero regressions, zero secret exposure, and a clean database state afterward.

---

## 8. Security & Data-Integrity Preservation Matrix

| # | Invariant | Enforcing Mechanism (DB + App) | Phase 4 Verification Point |
|---|---|---|---|
| **S1** | Strict User JWT / RLS Execution | `createSupabaseServerClient()` with user JWT; `auth.uid()` checked in every RLS policy & `SECURITY DEFINER` RPC | `P4.1`–`P4.10` integration + security suites |
| **S2** | Zero `service_role` Usage in App Layer | `000007` revokes `public.*` from `service_role`; `createSupabaseAdminClient()` forbidden in routes/services | `P4.1` static check + `P4.11` security gate |
| **S3** | `404` Cross-Tenant Ownership Masking | `assertResourceOwnership()` (`404`) and RPC `P0002 [NOT_FOUND]` mapped to `404` in `handleRouteError` | `P4.1`, `P4.2`–`P4.10`, `P4.11` cross-user probe |
| **S4** | Zero Raw Postgres / Secret Error Leaks | `P4.1` PostgREST mapper + `sanitizeErrorMessage` / `sanitizeErrorForLog` in `src/lib/api/errors.ts` | `P4.1` unit tests + error payload inspection |
| **S5** | Idempotent Claim, Lease & Token Fencing | `claim_analysis_run`, `renew_analysis_run_lease`, `complete_analysis_run_persistence`, `fail_analysis_run` require `(runId, claimToken, attemptNumber)` | `P4.3`, `P4.4`, `P4.5`, `P4.11` concurrency tests |
| **S6** | Atomic Run Persistence | `complete_analysis_run_persistence` executes all inserts/updates/supersession inside one PL/pgSQL transaction | `P4.5` poisoned-payload rollback test |
| **S7** | Server-Allocated `REQ-###` Codes | `complete_analysis_run_persistence` & `create_requirement_with_evidence` compute sequential codes server-side; `requirements` is `SELECT`-only for `authenticated` | `P4.5`, `P4.6` monotonic code tests |
| **S8** | `supersede_pending_requirements` Isolation | Revoked from `public`, `anon`, `authenticated`; GUC `briefready.allow_system_supersede` checked inside `enforce_requirement_lifecycle_invariants`; only `pending`/`needs_revision` superseded | `P4.5` security + `supersede_pending` test |
| **S9** | Material-Edit Approval Reset | `enforce_requirement_lifecycle_invariants` resets `approved -> pending` (`approved_by`/`approved_at = null`) on `title`/`description`/`category`/`classification` updates | `P4.6` integration test + UI reload |
| **S10** | Approved-Clarification Evidence Gating | `enforce_requirement_evidence_provenance` & `enforce_clarification_response_lifecycle` & `review_clarification_response_atomic` allow evidence only from `'approved'` responses targeting active (non-`rejected`, non-`superseded`) reqs | `P4.7`, `P4.11` trigger tests |
| **S11** | Approved-Requirement Checklist Gating | `enforce_checklist_requirement_approved` blocks `checklist_tasks` unless target `requirement_id` has `approval_status = 'approved'` in same owned project | `P4.9`, `P4.11` trigger tests |
| **S12** | Readiness & Brief Gating | Brief builder filters strictly to `approval_status = 'approved'`; `compute_project_readiness_metrics` exposes active vs pending/open blockers to `src/lib/scoring/readiness.ts` | `P4.8`, `P4.10`, `P4.11` boundary tests |

---

## 9. Historical Architecture Decisions (Resolved in `P4.1`–`P4.11`)

The following architectural, database, contract, operational, and testing questions were identified during the initial `2026-12-07` pre-implementation audit and have now been resolved across `P4.1`–`P4.11` (Option A completed-run hydration on `POST /api/analysis`, discriminated `PATCH /api/requirements` and `POST`/`PATCH /api/clarifications`, non-mutating `GET /api/readiness` vs persistent `POST /api/readiness`, explicit developer `ready` lifecycle transition validation, archive-only project policy, migrations `000009`–`000011`, and full live Playwright `W1`–`W10` end-to-end verification in [`tests/e2e/mvp-workflow.spec.ts`](../../tests/e2e/mvp-workflow.spec.ts)):

### A. Architecture & Execution Flow Decisions

1. **Completed-Run Replay Payload on `POST /api/analysis` (`P4.3` / `P4.5`):**
   `claim_analysis_run` on completed idempotent replay (`replayed === true`) returns `{ runId, analysisSummary, resultSummary, sources, ... }` without `requirements[]`, `missingDecisions[]`, or `clarificationQuestions[]`.
   - *Option A:* Hydrate full persisted entities queried by `analysis_run_id` on replay so replay responses match fresh `200` execution payloads byte-for-byte.
   - *Option B:* Return a distinct replay summary payload matching `resultSummary` and let the UI fetch `GET /api/requirements` + `GET /api/clarifications`.
   - *Trade-off:* Option A simplifies client state (`ProjectWorkspaceShell`) with modest read cost; Option B reduces replay latency and payload size.

2. **Manual Requirement & Detail-Update Route Surface (`P4.6`):**
   `src/app/api/requirements/route.ts` currently only defines `GET` and `PATCH` (routing only `review_requirement_approval`), leaving `create_requirement_with_evidence`, `update_requirement_details`, and `add_client_instruction_evidence` unexposed.
   - *Option A:* Add `POST /api/requirements` (create via `create_requirement_with_evidence`) and discriminate `PATCH /api/requirements` by `action` (`review` | `edit_details` | `add_evidence`) or introduce dedicated `[requirementId]` and evidence sub-routes under `src/app/api/requirements/`.
   - *Trade-off:* Dedicated `[requirementId]` RESTful sub-routes keep Zod schemas unambiguous vs `action`-tagged single-route `PATCH`.

3. **Clarification Mutation Surface (`P4.7`):**
   `GET/PATCH /api/clarifications` currently handles response creation (`POST`) and atomic response review (`PATCH`), with no endpoint handlers for `clarification_questions` (`status: 'sent'`, text/associations edit) or `missing_information` (`open -> dismissed/resolved`, requirement link updates).
   - *Decision needed:* Expose via discriminated `action` payloads on `PATCH /api/clarifications` or add dedicated sub-routes (e.g., `/api/clarifications/questions`, `/api/clarifications/missing-info`).

4. **Readiness `GET` vs `POST` & Project `'ready'` Lifecycle Transition (`P4.10`):**
   Both `GET /api/readiness` and `POST /api/readiness` currently invoke `readinessService.assessProject()`.
   - *Decision needed:* Should `GET /api/readiness` be strictly non-mutating (calling `compute_project_readiness_metrics` + returning latest `readiness_assessments` snapshot alongside live evaluation), while `POST /api/readiness` persists via `record_readiness_assessment` and updates `projects.readiness_score` (and optionally updates `projects.status` to `'ready'` / `'in_review'`)?
   - Also decide what updates `projects.status = 'ready'`: automatic inside `POST /api/readiness` when readiness status passes, or explicit developer action?

5. **Checklist Task Creation Mode (`P4.9`):**
   Determine whether `POST /api/tasks` only supports creating a single manual task (`createChecklistTaskInputSchema`) or should also support an action/mode to auto-generate starter checklist tasks across all `'approved'` requirements in a project.

6. **`ServiceContext` Injection Pattern (`P4.1`):**
   Decide whether `ServiceContext` (`src/services/types.ts`) receives an instantiated `SupabaseClient<Database>` (or lazily calls `createSupabaseServerClient()` inside service base/repository helpers), ensuring `src/app/api/*` tests can mock cleanly while production always binds per-request SSR cookies.

### B. Potential Database & Migration Changes (Evaluate Before Applying)

7. **Guarding Direct `projects.status` & `projects.readiness_score` Updates (`P4.2` / `P4.10`):**
   `authenticated` currently holds an `UPDATE` grant on `projects`. While application routes in Phase 4 will exclude `readiness_score` (and system-managed `status` transitions) from `PATCH /api/projects/[projectId]`, no database `BEFORE UPDATE` trigger prevents direct client PostgREST updates to `projects.readiness_score` or invalid direct `projects.status` jumps (`draft` <-> `archived` / `analyzing` / `in_review` / `ready`).
   - *Decision needed:* Keep enforced at the Next.js API layer during Phase 4, or author migration `000009` adding a lifecycle trigger on `projects`?

8. **Validating the Six `NOT VALID` Check Constraints (`P4.1` / `P4.11`):**
   `docs/deployment/supabase-development-state.md` documents `6` `CHECK` constraints marked `NOT VALID` in `ubgompdlvsubvhatafao`: five non-empty trimmed text checks (`requirements.title`, `requirements.description`, `requirement_evidence.source_label`, `requirement_evidence.excerpt`, `clarification_responses.response_text` from `000006`) plus `chk_requirement_evidence_clarification_requires_response` (`000003`). All future writes are already checked; `NOT VALID` only skips historical rows.
   - *Decision needed:* Confirm leaving them as-is during Phase 4 rather than running `VALIDATE CONSTRAINT`.

9. **Archive-Only Project Lifecycle (`ON DELETE RESTRICT` & No `DELETE` Privilege) (`P4.2` / `P4.11`):**
   `authenticated` holds `SELECT, INSERT, UPDATE` only (no `DELETE` privilege on `projects`), `src/app/api/projects/[projectId]/route.ts` exposes `GET` and `PATCH` only, and child tables (`analysis_runs`, approved `clarification_responses` evidence) carry `ON DELETE RESTRICT` protections.
   - *Decision needed:* Confirm archive-only (`status = 'archived'` via `PATCH`) as the permanent user lifecycle rather than adding a project `DELETE` route/privilege.

### C. API & Validation Contract Changes

10. **`createRequirementInputSchema` `code` & AI-Field Alignment (`P4.6`):**
    `createRequirementInputSchema` requires client `code` (`max 40`) and lacks `factorRationales` & `ambiguityNotes`, whereas `create_requirement_with_evidence` allocates `REQ-###` server-side. Decide whether to drop `code` from request input (or treat as ignored) and add `factorRationales` / `ambiguityNotes` validation.
11. **`requirementApprovalActionSchema` `clearNotes` Field (`P4.6`):**
    Decide whether sending `reviewerNotes: ""` or `null` implies `p_clear_notes = true`, or expose an explicit `clearNotes?: boolean` field.
12. **`generateBriefInputSchema` `includeUnresolvedBlockers` Behavior (`P4.8`):**
    Define exact behavior when `includeUnresolvedBlockers === false` and open `missing_information` or `pending_review` clarification responses exist: return `422 UNPROCESSABLE_ENTITY` (`DOMAIN_INVARIANT_VIOLATION`), or exclude blocker appendix sections?
13. **`updateBriefSectionInputSchema` Brief `status` Validation & Section ID (`P4.8`):**
    Add explicit `status` enum (`draft | ready_for_review | finalized`) mapping to `update_requirement_brief_section.p_status` (note: this updates brief-level `requirement_briefs.status`, not a per-section column) and clarify whether `'finalized'` briefs allow subsequent edits or require a new version; also ensure generated section `id`s are UUIDs matching `sectionId: uuidSchema`.
14. **`createChecklistTaskInputSchema` `importanceScore` & `dueDate` (`P4.9`):**
    Since `checklist_tasks.importance_score` is `NOT NULL` (`numeric(4,2)`, no default), decide whether `importanceScore` becomes required in Zod input or is derived server-side from the target approved requirement's `weighted_score` when omitted; also tighten `dueDate` validation to `YYYY-MM-DD`.

### D. Technical Risks & Operational / Serverless Performance Concerns

15. **Serverless HTTP Timeout Budget for Synchronous Multi-Source Analysis (`P4.3` / `P4.4`):**
    `analyzeRequirements()` issues `N + 2` sequential Gemini calls with `30s` default per-call timeout (`~360s` theoretical max for `10` sources; live 1-source runs averaged `17–23s`). On Vercel/serverless runtimes with lower default route timeouts (e.g., `60s`), `10`-source synchronous `POST /api/analysis` requests can suffer gateway termination leaving the UI stranded while the run stays locked until lease expiry.
    - *Options to decide before `P4.4`:*
      - *(1) Sync with configured `maxDuration` + strict initial source-count/character cap (e.g., max 2–3 sources sync),* OR
      - *(2) Asynchronous background job / webhook / queue returning `202 Accepted` with status polling (`GET /api/analysis?runId=...`),* OR
      - *(3) Parallelize Stage A per-source extractions carefully against Gemini rate limits while renewing lease.*
16. **Large Hydrated Read Payloads (`P4.5`–`P4.7`):**
    Hydrating `requirements` + `evidence[]` + `clarificationIds[]` for large projects without default pagination bounds could exceed reasonable serverless JSON payloads (`apiSuccess`). Enforce explicit default/max `pageSize` on `/api/requirements` and `/api/clarifications`.
17. **Retained Phase 3.3.3 Synthetic Records & Test Isolation Policy (`P4.2`–`P4.11`):**
    The `29` isolated Phase 3.3.3 synthetic records in `ubgompdlvsubvhatafao` are intentionally retained for now, must not be deleted, and are not a prerequisite cleanup blocker for integration. Decide standard unique-naming and isolated-fixture conventions so new live tests never touch retained records and preserve existing FK and security constraints.

### E. Missing Test Coverage

18. **Live Integration Test Execution Strategy (`P4.11`):**
    `tests/integration/api-routes.test.ts` currently exercises mocked handlers/stubs. Phase 4 needs an opt-in live-Supabase integration harness (running when explicit dev credentials are configured, using unique identifiers and isolated records without modifying the 29 retained synthetic records).
19. **Concurrent & Crash-Recovery Fault Injection (`P4.3`–`P4.5`):**
    Automated tests are missing for race conditions: concurrent overlapping `Idempotency-Key` requests, lease expiration + second-worker reclaim + first-worker fencing rejection on `complete_analysis_run_persistence`, and HTTP UI behavior when `POST /api/analysis` replays vs returns `409` / `504`.
20. **End-to-End Authenticated Browser Journeys (`P4.11`):**
    `tests/e2e/app-shell.spec.ts` covers basic shell rendering only; authenticated user sign-in (`W1`) through readiness (`W10`) Playwright specs need fixtures and cleanup guarantees.
