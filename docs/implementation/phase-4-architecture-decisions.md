# BriefReady — Step 4.1: Phase 4 Architecture Decision Review

- **Review Date:** 2026-12-07
- **Branch:** `sujith/ai-requirement-intelligence`
- **Baseline Commit:** `1adf6c7df361066834a256d3d8503387965c90d4` (`1adf6c7`)
- **Integration Plan Reference:** [`docs/implementation/phase-4-integration-plan.md`](phase-4-integration-plan.md)
- **Database State Reference:** [`docs/deployment/supabase-development-state.md`](../deployment/supabase-development-state.md)

---

## 1. Executive Summary & Decision Index

This document reviews all **20 unresolved decisions (`D01`–`D20`)** identified during the Step 4 integration-readiness audit of BriefReady, provides a grounded technical proposal for each, evaluates multi-source Gemini pipeline execution and failure recovery, and corrects the prior test-data cleanup prerequisite (**the `29` isolated Phase 3.3.3 synthetic records in `ubgompdlvsubvhatafao` are intentionally retained for now and must not be deleted**).

| ID | Plan Ref | Area | Topic | Recommended Option | Timing / Gate | User Approval Needed |
|---|---|---|---|---|---|---|
| **D01** | `#1` | B / C | Completed-run replay payload on `POST /api/analysis` | Hydrate persisted entities (`requirements`, `missingInformation`, `clarificationQuestions`) matching fresh `200` shape | Before `P4.3` | Yes |
| **D02** | `#2` | D | Manual requirement & detail/evidence route surface | Add `POST /api/requirements` + action-discriminated `PATCH /api/requirements` (with deterministic importance recomputation) | Before `P4.6` | Yes |
| **D03** | `#3` | D | Clarification question & missing-info mutation surface | Action-discriminated `PATCH /api/clarifications` alongside existing response review | Before `P4.7` | Yes |
| **D04** | `#4` | D | Readiness `GET` vs `POST` & `projects.status = 'ready'` lifecycle | Separate non-mutating `GET` from persisting `POST`; update `projects.status` cautiously inside readiness/project flow | Before `P4.10` | Yes |
| **D05** | `#5` | D | Checklist task creation mode (`POST /api/tasks`) | Support manual single task + opt-in batch generation from `'approved'` requirements | Before `P4.9` (batch mode deferrable) | Confirm |
| **D06** | `#6` | A | `ServiceContext` & authenticated SSR Supabase client injection | Inject per-request `supabase: SupabaseClient<Database>` on `ServiceContext` from auth helper; forbid admin client | **Before `P4.1`** | Yes |
| **D07** | `#7` | E | Guarding direct `projects.status` & `projects.readiness_score` updates | Defer DB trigger; enforce route-level column allowlist in `P4.2` & `P4.10` (revisit pre-production hardening migration) | Deferrable (`P4.2` interim / optional migration) | Yes |
| **D08** | `#8` | E | Validating the 6 `NOT VALID` check constraints | Keep `NOT VALID` during Phase 4 (writes already validated); defer historical `VALIDATE CONSTRAINT` to pre-prod | Deferrable | Confirm |
| **D09** | `#9` | E | Archive-only project lifecycle (`no DELETE` & `ON DELETE RESTRICT`) | Keep archive-only via `PATCH` (`status = 'archived'`); do not add `DELETE /api/projects/[projectId]` | **Before `P4.2`** | Yes |
| **D10** | `#10` | D | `createRequirementInputSchema` `code` & AI fields (`factorRationales`, `ambiguityNotes`) | Make client `code` optional/ignored (server `REQ-###`) and add `factorRationales` + `ambiguityNotes` validation | Before `P4.6` | Yes |
| **D11** | `#11` | D | `requirementApprovalActionSchema` `clearNotes` behavior | Add explicit optional `clearNotes?: boolean` and infer clear when `reviewerNotes === null` or empty string if confirmed | Before `P4.6` | Confirm |
| **D12** | `#12` | D | `generateBriefInputSchema` `includeUnresolvedBlockers` gating | When `false` and open blockers exist, fail closed (`422`); when `true`, snapshot unresolved blocker appendix | Before `P4.8` | Yes |
| **D13** | `#13` | D | Brief `status` validation & section ID format (`updateBriefSectionInputSchema`) | Add optional brief-level `status` enum, generate UUID `sections[].id`, and guard `'finalized'` edits vs new versions | Before `P4.8` | Yes |
| **D14** | `#14` | D | `createChecklistTaskInputSchema` `importanceScore` & `dueDate` | Derive default `importance_score` from target approved requirement `weighted_importance_score` (optional validated override); enforce `YYYY-MM-DD` `dueDate` | Before `P4.9` | Yes |
| **D15** | `#15` | B | Serverless timeout budget & execution architecture | Bounded Sync MVP: keep Milestone 1.2 DB lifecycle, bounded Stage A concurrency (`2–3`), Stage A/B/C lease heartbeats, explicit `maxDuration` after platform check | **Before `P4.3` / `P4.4`** | Yes |
| **D16** | `#16` | D | Large hydrated read payloads & pagination bounds | Add opt-in/bounded pagination on `/api/requirements` & `/api/clarifications` while keeping response backwards-compatible | Before `P4.5` (`GET` hydration) | Confirm |
| **D17** | `#17` | Test | Retention of 29 Phase 3.3.3 synthetic records & test isolation | Intentionally retain the 29 rows; isolate every test via unique per-run identifiers & isolated accounts | **Before `P4.2`** (policy active now) | Confirm |
| **D18** | `#18` | Test | Live integration test harness & credential gating | Env-gated opt-in live Vitest integration suite against `ubgompdlvsubvhatafao` separate from default mocked `npm test` | Can defer to `P4.11` | Confirm |
| **D19** | `#19` | Test | Concurrent & crash-recovery fault injection tests | Mocked route/RPC concurrency tests in `P4.3`–`P4.5` + live lease/fencing harness in `P4.11` | Incrementally `P4.3`–`P4.5`, full in `P4.11` | Confirm |
| **D20** | `#20` | Test | End-to-end authenticated browser journeys (`W1`–`W10`) | Isolated ephemeral Playwright auth fixture covering `W1`–`W10` after `P4.10` stabilizes | Deferrable to `P4.11` | Confirm |

---

## 2. Deep-Dive Architectural Focus Areas (`A`–`E`)

### A. Supabase Architecture (`D06`, `P4.1` Error Handling & Ownership)

- **SSR Client & `ServiceContext`:** `src/services/types.ts` currently defines `export interface ServiceContext { userId: string }` (note: named `ServiceContext`, not `ServiceRequestContext`). During request handling, `requireAuthenticatedUser()` in [`src/lib/auth/session.ts`](../../src/lib/auth/session.ts) already instantiates `createSupabaseServerClient()` and resolves `supabase.auth.getUser()`.
- **Injected vs Internal Instantiation:** Extending `requireAuthenticatedUser()` to return `{ ok: true, user, supabase }` and passing `supabase` on `ServiceContext` guarantees a single SSR client instance bound to the caller's JWT (`auth.uid()`), prevents `next/headers` coupling inside service classes, simplifies service unit mocking, and keeps [`createSupabaseAdminClient()`](../../src/lib/supabase/server.ts) strictly unused on `public.*` (where migration `000007` denies `service_role` all privileges).
- **Double Ownership Enforcement (`404` Masking):** Every SQL RLS policy and `SECURITY DEFINER` RPC filters by `owner_id = auth.uid()` and raises `P0002` (`[NOT_FOUND]`). Application logic mirrors [`assertResourceOwnership()`](../../src/lib/auth/session.ts) by returning `404 NOT_FOUND` on unowned or missing IDs, aligned with [`docs/API_CONTRACTS.md`](../API_CONTRACTS.md) once documentation notes are updated in `P4.1`.
- **PostgREST Error Translation:** `handleRouteError` in [`src/lib/api/handler.ts`](../../src/lib/api/handler.ts) must intercept Supabase `PostgrestError` shapes (`{ code, message, details, hint }`) by SQLSTATE + explicit bracketed RPC prefix tags (`[NOT_FOUND]` / `P0002` -> `404`, `[CONFLICT]` / `P0001` / `23505` / `23503` -> `409`, `[VALIDATION_ERROR]` / `23514` / `22P02` -> `400`, `[UNPROCESSABLE_ENTITY]` / trigger invariants -> `422`, `[UNAUTHORIZED]` -> `401`, `42501` -> `403`), scrubbing raw table/constraint details via [`sanitizeErrorMessage`](../../src/lib/api/errors.ts).

### B. Multi-Source Analysis Execution & Performance Analysis (`D01`, `D15`)

#### Measured Pipeline Parameters in Code & Database

1. **Source Payload Ceilings ([`ai-analysis.ts`](../../src/lib/validation/ai-analysis.ts) & `claim_analysis_run`):**
   - Maximum `10` sources per run (`MAX_ANALYSIS_SOURCES = 10`).
   - Minimum `20` chars, maximum `50,000` chars per source (`MAX_SOURCE_TEXT_LENGTH = 50_000`).
   - Maximum `180,000` aggregate chars across all sources (`MAX_AGGREGATE_SOURCE_TEXT_LENGTH = 180_000`).
2. **Current Call Topology ([`analyze-requirements.ts`](../../src/lib/ai/analyze-requirements.ts)):**
   - **Stage A:** Loops sequentially (`for (const source of sources)`) making `N` calls (`1..10`) to `runStructured()`.
   - **Stage B:** `1` call passing sanitized Stage A candidates + all `sources` context.
   - **Stage C:** `1` call passing Stage B classified hints + combined source text (up to `180,000` chars).
   - **Stages D & E:** Local deterministic scoring + grounding/reference validation (`< 50 ms`).
   - **Total Sequential Gemini Requests:** **`N + 2`** (`3` calls for `1` source; **`12` sequential calls** for `10` sources).
3. **Timeout & Retry Profile ([`structured-output.ts`](../../src/lib/gemini/structured-output.ts)):**
   - `DEFAULT_GEMINI_TIMEOUT_MS = 30_000` (`30s` abort timeout per call; zero internal retries in `generateStructuredOutput()`).
   - Worst-case Gemini wait under current sequential code: `(N + 2) * 30s` -> **`90s`** (`1` source) up to **`360s` (`6 minutes`)** (`10` sources), before accounting for DB claim/persistence overhead.
4. **Database Lease Profile (`claim_analysis_run` & `renew_analysis_run_lease` in migration `000008`):**
   - `claim_analysis_run` defaults to `p_lease_seconds = 300` (clamped `30..1800s`).
   - `renew_analysis_run_lease` extends from `greatest(coalesce(lease_expires_at, now), now)` by `p_extend_seconds = 120` (clamped `30..1800s`).
5. **Existing Deployment Config State:**
   - [`next.config.ts`](../../next.config.ts) specifies only `distDir`, `reactStrictMode`, and `poweredByHeader`.
   - No `vercel.json` exists in the repository, and [`src/app/api/analysis/route.ts`](../../src/app/api/analysis/route.ts) does not export `maxDuration`.
   - [`src/types/enums.ts`](../../src/types/enums.ts) notes explicitly that Milestone 1.2 restricts `ANALYSIS_RUN_STATUSES` to `["running", "completed", "failed"]` (`queued`/`cancelled` excluded because no job queue or cancel API was migrated).

#### Hosting & Platform Settings That Must Be Verified Before `P4.4`

Because exact serverless limits depend on the target deployment account and runtime plan (do not assume platform numbers):

1. **Hosting Plan & Execution Mode:** Vercel account tier (Hobby vs Pro vs Enterprise) and whether **Fluid Compute** is enabled on the Next.js project (`maxDuration` ceiling differs sharply between standard serverless defaults and Fluid Compute).
2. **Gateway / Proxy Request Timeouts:** Any upstream CDN, reverse proxy, or platform gateway idle/header timeout sitting in front of `POST /api/analysis`.
3. **Route Segment Configuration:** Explicit `export const maxDuration` supported in [`src/app/api/analysis/route.ts`](../../src/app/api/analysis/route.ts) (or `vercel.json` function config).
4. **Gemini Quota & Rate Limits:** Requests per minute (RPM), tokens per minute (TPM — critical when Stage B & Stage C send up to `180k` chars + candidates), and concurrent request allowances for `GEMINI_MODEL`.
5. **Supabase / PostgREST Statement Timeout:** Role/API statement timeout when `complete_analysis_run_persistence` inserts up to dozens of requirements + evidence + questions in one transaction.

#### Recommended MVP Execution Architecture & Failure Recovery (`D15`)

- **Why NOT an Async Queue Worker in Phase 4 MVP:** Introducing `202 Accepted` async jobs requires a new SQL migration altering `analysis_runs.status` constraints, durable queue/worker infrastructure (Vercel Cron/Workflows, Upstash, or Inngest), a `GET /api/analysis` polling/cancellation API, and major UI polling refactors — contradicting the approved Milestone 1.2 synchronous leased schema (`running | completed | failed`). Note also that firing unawaited background promises inside a serverless route after returning HTTP `202` risks immediate worker freeze unless a durable queue or platform `waitUntil` runtime is configured.
- **Recommended MVP Architecture (Bounded Synchronous + Concurrent Stage A + Stage Lease Heartbeats):**
  1. **Parallelize Stage A Within Bounded Concurrency (`2`–`3` sources at a time):** Stage A per-source extraction calls are mutually independent and currently run `for (const source of sources)` serially (`10` serial waits). Running Stage A in bounded waves of concurrency `3` (preserving source array order during aggregation) reduces `10`-source sequential call waves from **`12` waves (`~360s` ceiling) down to `6` waves (`4` Stage A waves + Stage B + Stage C -> `~180s` ceiling)**, and reduces `3`-source runs from `5` waves to `3` waves.
  2. **Stage-Boundary Lease Heartbeats (`renew_analysis_run_lease`):** Claim with a **shorter initial lease** (e.g., `p_lease_seconds = 120`–`150s` instead of `300s`), then call `renew_analysis_run_lease(runId, claimToken, attemptNumber, 120)` after Stage A completes and again after Stage B completes before Stage C & persistence.
  3. **Calibrated Route Timeout & Configurable Sync Source Cap:** Configure `export const maxDuration` in [`src/app/api/analysis/route.ts`](../../src/app/api/analysis/route.ts) to the verified hosting maximum, add a pre-stage remaining-wall-clock check before Stage B / Stage C (`fail_analysis_run` immediately if insufficient headroom remains), and add an env-tunable `MAX_SYNC_ANALYSIS_SOURCES` safety guard if verified hosting `maxDuration` cannot comfortably cover `10` sources (`180s`–`360s`).
  4. **Failure-Recovery Behavior:**
     - *Managed Gemini timeout (`30s`), invalid JSON, grounding failure, or wall-clock abort:* `catch` runs `fail_analysis_run(runId, claimToken, attemptNumber, code, sanitizedMessage)`. DB transitions `analysis_runs.status -> 'failed'` and restores `projects.status` `'analyzing' -> 'draft'` (if no prior completed runs exist). The user can retry immediately with the same `Idempotency-Key`, cleanly reclaiming with `attemptNumber + 1` and a new `claimToken`.
     - *Unmanaged serverless kill (`SIGKILL` / gateway `504` before `catch` executes):* Because initial `p_lease_seconds` is short (`120`–`150s`) rather than `300s`, the stale `'running'` lease clears within ~2 minutes (rather than 5 minutes), after which retry reclaims via `claim_analysis_run` (`attemptNumber + 1`). If a slow container later wakes up and attempts `renew_analysis_run_lease` or `complete_analysis_run_persistence`, `[CONFLICT]` fencing rejects the stale `(claimToken, attemptNumber)`.

### C. AI Persistence & Provenance Mapping (`P4.3`–`P4.5`)

- **Input Normalization & Deterministic Hash (`P4.3`):** Normalize both single-source (`runAnalysisRequestSchema`) and multi-source (`multiSourceAnalysisRequestSchema`) inputs inside `runAnalysisPayloadSchema` to sorted canonical array `[{ sourceTempKey, sourceType, sourceLabel, sourceText }]` (using `"src-1"` for single-source), then compute SHA-256 over stable sorted JSON (`projectId`, `reanalysisMode`, normalized `sources`) for `p_request_hash`.
- **`sourceTempKey` Provenance Mapping (`P4.5`):** Because `SOURCE_EVIDENCE_JSON_SCHEMA` in `analyze-requirements.ts` instructs Gemini to emit `(sourceType, sourceLabel, excerpt, locationHint, confidenceNote)` without DB UUIDs or `sourceTempKey`, the persistence mapper resolves each grounded evidence item's `(sourceType, lower(btrim(sourceLabel)))` back to the matching claimed source entry returned by `claim_analysis_run` (which already enforces unique normalized `(source_type, source_label)`), attaching authoritative `{ sourceTempKey, analysisRunSourceId, projectSourceId, analysisRunId }`.
- **`factorRationales` & `ambiguityNotes` Preservation (`P4.5`):** `buildScoredRequirementDraft()` does not attach `factorRationales` or `ambiguityNotes` onto `AnalyzedRequirementDraft.requirement`. The persistence mapper must join `result.requirements` with `result.structuredOutput.confirmedRequirements` and `result.structuredOutput.unclearRequirements` by `tempKey` and project flat `{ weightedScore, importanceRationale, factorRationales, ambiguityNotes }` into `complete_analysis_run_persistence.p_requirements`.

### D. User Workflows (`D02`–`D05`, `D10`–`D14`, `D16`)

- **Requirement Editing & Evidence (`P4.6`):** `update_requirement_details` updates factors/scores alongside text fields; whenever any factor changes, TypeScript service logic must recompute `weighted_importance_score`, `priority_band`, and `importance_rationale` via [`importance.ts`](../../src/lib/scoring/importance.ts) before calling the RPC. Routes and UI must replace row state directly from the RPC return row so trigger-driven `'approved' -> 'pending'` resets update UI badges immediately.
- **Brief Storage Contract (`P4.8`):** `public.requirement_briefs` stores `sections` as JSONB (`id`, `key`, `title`, `content`, `order`, `sourceRequirementIds` per `briefSectionSchema`), while `update_requirement_brief_section` takes `p_section_id text` and updates **brief-level `requirement_briefs.status`** (`draft | ready_for_review | finalized`) — not a separate sections table or per-section status column.
- **Checklist Task Integrity (`P4.9`):** `checklist_tasks.importance_score` is `NOT NULL numeric(4,2)` with no default, while `createChecklistTaskInputSchema` omits it; deriving it server-side from the target `'approved'` requirement's `weighted_importance_score` preserves domain scoring ownership and avoids schema bloat.
- **Readiness Separation (`P4.10`):** `GET /api/readiness` currently invokes `assessProject()` identically to `POST`. Separating `GET` (non-mutating read of `compute_project_readiness_metrics` + `evaluateStarterReadiness` + latest snapshot metadata) from `POST` (persisting via `record_readiness_assessment`, updating `projects.readiness_score`) eliminates unintended DB writes on page loads.

### E. Database Evolution & Retained Fixtures (`D07`–`D09`, `D17`)

- **Zero Mandatory Migrations Needed for Phase 4 MVP:** All `13` client RPCs and `5` security triggers work cleanly with current Phase 4 workflows (`D09` confirms archive-only `projects`; `D08` confirms keeping the `6` `NOT VALID` constraints as-is since all future writes are enforced). Only `D07` (a DB trigger preventing direct `authenticated` mutation of `projects.readiness_score` or invalid direct `projects.status` transitions) warrants evaluation as an optional hardening migration if defense-in-depth beyond Next.js API routes is desired now.
- **Intentional Retention of the `29` Phase 3.3.3 Synthetic Records:** The `2` `@example.test` auth users, `2` archived projects, and `25` child rows remain intentionally in `ubgompdlvsubvhatafao`. Cleanup is **not** a prerequisite for integration, they **must not** be deleted, and all Phase 4 live tests must use isolated accounts and unique per-run identifiers under existing RLS and FK rules.

---

## 3. Detailed Decision Proposals (`D01`–`D20`)

### Decision D01 (Plan `#1`): Completed-Run Replay Payload on `POST /api/analysis`

- **Exact Question:** When `claim_analysis_run` returns `replayed: true` on a previously completed run (`resultSummary` + `analysisSummary` only, without `requirements[]`), should `POST /api/analysis` hydrate full persisted entities from the database or return a summary-only replay payload?
- **Available Alternatives:**
  1. **Option A (Hydrate Full Run Entities on Replay):** On `replayed === true` for `status = 'completed'`, query persisted `requirements` (+ `requirement_evidence`, `clarificationIds`), `missing_information`, `clarification_questions`, and `analysis_runs` by `analysis_run_id` and return the identical `200` data contract as a fresh run, with `meta.replayed = true`.
  2. **Option B (Summary-Only Replay):** Return `claim_analysis_run`'s `resultSummary` & `analysisSummary` when `replayed === true`, requiring clients to detect `meta.replayed` and perform follow-up `GET /api/requirements` + `GET /api/clarifications` fetches.
- **Advantages & Disadvantages:** Option A gives client retries a single canonical response shape, simplifies [`ProjectWorkspaceShell`](../../src/components/projects/project-workspace-shell.tsx), and supports true HTTP idempotency (`4` indexed `SELECT` queries via `idx_*_analysis_run_id`). Option B saves those `4` reads on retry at the cost of dual response schemas and client waterfall fetches.
- **Security & Data-Integrity Implications:** All hydration queries execute via `createSupabaseServerClient()` under user JWT RLS + `analysis_run_id` filter (`owner_id = auth.uid()`), preserving strict tenant isolation while exposing authoritative server-allocated `REQ-###` IDs.
- **Impact on Existing DB RPCs & TypeScript Contracts:** Zero DB RPC changes (`claim_analysis_run` unchanged). Requires defining one shared `AnalysisRouteSuccessData` TypeScript contract returned cleanly by both fresh execution and replay in [`src/app/api/analysis/route.ts`](../../src/app/api/analysis/route.ts).
- **Implementation Complexity:** Low–Medium (reuses the exact `P4.5` hydration helpers needed immediately for post-persistence response assembly anyway).
- **Recommended Option:** **Option A (Hydrate Full Run Entities on Replay).**
- **Reason for Recommendation:** True idempotent REST retries should return an equivalent business representation whether the client caught the first `200` or timed out and retried with the same `Idempotency-Key`; reusing the `P4.5` hydration query costs negligible DB latency (~4 indexed reads) and eliminates dual-schema client bugs.
- **Timing / Gating:** **Must resolve before `P4.3`** (replay shape affects `P4.3` harness & `P4.5` response assembly).

---

### Decision D02 (Plan `#2`): Manual Requirement & Detail-Update Route Surface (`P4.6`)

- **Exact Question:** [`src/app/api/requirements/route.ts`](../../src/app/api/requirements/route.ts) currently defines only `GET` and `PATCH` (routing only `review_requirement_approval`). How should `create_requirement_with_evidence`, `update_requirement_details`, and `add_client_instruction_evidence` be exposed?
- **Available Alternatives:**
  1. **Option A (`POST` + Discriminated `PATCH` on `/api/requirements`):** Keep [`src/app/api/requirements/route.ts`](../../src/app/api/requirements/route.ts), add `POST` (manual create via `create_requirement_with_evidence`), and extend `PATCH` with a discriminated union `action` (`review` | `edit_details` | `add_evidence`), optionally maintaining backwards-compatible fallback if existing caller omits `action` on approval payloads.
  2. **Option B (RESTful `[requirementId]` Sub-Routes):** Add `POST /api/requirements`, plus new route handlers under `[requirementId]` (`PATCH` details/approval) and `/evidence` (`POST` evidence) inside `src/app/api/requirements/`.
- **Advantages & Disadvantages:** Option A matches [`src/app/api/clarifications/route.ts`](../../src/app/api/clarifications/route.ts)'s existing `z.discriminatedUnion("action", ...)` pattern, keeps existing [`ApprovalActions`](../../src/components/requirements/ApprovalActions.tsx) / `/api/requirements` endpoint paths working, and consolidates Zod discrimination in one route handler. Option B provides cleaner REST semantics (`/[id]`) at the cost of adding two new route files and updating existing UI/integration test paths.
- **Security & Data-Integrity Implications:** Both options invoke the identical `SECURITY DEFINER` RPCs (`create_requirement_with_evidence`, `update_requirement_details`, `add_client_instruction_evidence`, `review_requirement_approval`) under user JWT. In `edit_details`, server logic MUST recompute deterministic `weighted_importance_score`, `priority_band`, and `importance_rationale` whenever importance factors change, and must refresh returned state so trigger `enforce_requirement_lifecycle_invariants` resets (`approved -> pending`) are never hidden.
- **Impact on Existing DB RPCs & TypeScript Contracts:** Zero DB changes. Adds `updateRequirementDetailsInputSchema` and `addClientInstructionEvidenceInputSchema` to [`src/lib/validation/requirement.ts`](../../src/lib/validation/requirement.ts) and methods on `RequirementService` ([`src/services/types.ts`](../../src/services/types.ts)). Supporting an omitted `action` default to `review` preserves backwards compatibility with [`requirementApprovalActionSchema`](../../src/lib/validation/requirement.ts).
- **Implementation Complexity:** Medium.
- **Recommended Option:** **Option A (`POST /api/requirements` + discriminated `PATCH /api/requirements` keeping `review` compatible when `action` omitted).**
- **Reason for Recommendation:** Matches BriefReady's established action-discriminated route convention (seen in [`clarifications/route.ts`](../../src/app/api/clarifications/route.ts)), avoids breaking existing `PATCH /api/requirements` callers, and exposes all 4 deployed requirement RPCs with minimal surface churn.
- **Timing / Gating:** **Must resolve before `P4.6`** (does not block `P4.1`–`P4.5`).

---

### Decision D03 (Plan `#3`): Clarification Question & Missing-Info Mutation Surface (`P4.7`)

- **Exact Question:** `GET/PATCH /api/clarifications` currently handles response submission (`POST` `action: "create_question" | "submit_response"`) and response review (`PATCH` via `reviewClarificationResponseInputSchema`), with no handlers for updating `clarification_questions` (`status: 'sent'`, edited text/associations) or `missing_information` (`status: 'dismissed' | 'resolved' | 'open'`, requirement links). How should those mutations be exposed?
- **Available Alternatives:**
  1. **Option A (Extend `PATCH /api/clarifications` via Discriminated `action`):** Add `review_response` (keeping backwards compatibility when `action` omitted if `responseId` + `reviewStatus` present), `update_question` (for `'sent'` status / text / associations), and `update_missing_info` (for `'dismissed'` / `'resolved'` / `'open'` status + `resolutionNote`).
  2. **Option B (New Sub-Routes `/api/clarifications/questions` & `/api/clarifications/missing-info`):** Separate resource endpoints for questions and missing info items.
- **Advantages & Disadvantages:** Option A matches `POST /api/clarifications`'s `clarificationPostSchema` discriminated pattern cleanly in one controller/service pair; Option B splits files unnecessarily for small payloads.
- **Security & Data-Integrity Implications:** All updates run under `authenticated` JWT + RLS policies on `clarification_questions` (verified by trigger `enforce_clarification_question_associations`) and `missing_information` / `missing_information_requirements`. Only `review_response` calls `review_clarification_response_atomic` to promote evidence onto requirements; `update_question` and `update_missing_info` cannot write `requirement_evidence` (`SELECT`-only for `authenticated`). Note: disallow transitioning a `missing_information` row manually via direct update if an unreviewed response exists without clear policy, and validate `associatedRequirementIds` non-null/owned.
- **Impact on Existing DB RPCs & TypeScript Contracts:** Zero DB changes. Adds `updateClarificationQuestionInputSchema` and `updateMissingInformationInputSchema` to [`src/lib/validation/clarification.ts`](../../src/lib/validation/clarification.ts) and methods to `ClarificationService`. Also clarify `GET /api/clarifications` return bundle (`clarifications` questions with hydrated `responses[]`, plus optional `missingInformation` or fetched together via `/api/requirements` + `/api/clarifications`).
- **Implementation Complexity:** Medium.
- **Recommended Option:** **Option A (Discriminated `PATCH /api/clarifications`, plus `createMissingInfo` / `updateQuestion` / `updateMissingInfo` methods in `ClarificationService`).**
- **Reason for Recommendation:** Directly mirrors existing `POST /api/clarifications` ergonomics, keeps `/api/clarifications` cohesive, and leverages existing RLS/trigger enforcement.
- **Timing / Gating:** **Must resolve before `P4.7`** (deferrable during `P4.1`–`P4.6`).

---

### Decision D04 (Plan `#4`): Readiness `GET` vs `POST` & `projects.status = 'ready'` Lifecycle (`P4.10`)

- **Exact Question:** Both `GET /api/readiness` and `POST /api/readiness` currently call `readinessService.assessProject()`. Should `GET /api/readiness` be strictly non-mutating while `POST /api/readiness` persists via `record_readiness_assessment`, and what drives `projects.status = 'ready'`?
- **Available Alternatives:**
  1. **Option A (`GET` Read-Only / `POST` Persists Snapshot + Explicit or Synced `ready` Status):** `GET /api/readiness` runs `compute_project_readiness_metrics(p_project_id)` + `evaluateStarterReadiness()` purely read-only (returning live metrics/status alongside `latestRecordedAt` / `lastRecordedScore` from `readiness_assessments` without mutating DB). `POST /api/readiness` persists via `record_readiness_assessment(...)` (updating `projects.readiness_score`) and, when non-archived project has `status === 'ready'` (`status` from assessment), optionally advances `projects.status` `'in_review' -> 'ready'` (or back `'ready' -> 'in_review'` if new edits/blockers regress readiness).
  2. **Option B (`GET` Persists on Read):** Keep calling `record_readiness_assessment` inside `GET` and `POST`.
  3. **Option C (`POST` Persists Readiness Snapshot Only; User Sets `projects.status = 'ready'` Manually via `PATCH /api/projects/[id]`):** Decouples `projects.status` completely from readiness persistence.
- **Advantages & Disadvantages:** Option B violates HTTP `GET` idempotency/safety and floods `readiness_assessments` with duplicate rows on every page refresh! Option A keeps `GET` fast, safe, and free of side effects while keeping `projects.readiness_score` (and optionally `ready` / `in_review` status) accurate when users explicitly run "Assess Readiness" (`POST`). Keeping `projects.status` synchronization controlled inside `POST /api/readiness` (when not `'draft'`/`'analyzing'`/`'archived'`) prevents stale `'ready'` badges when approved requirements change.
- **Security & Data-Integrity Implications:** `GET` invokes read-only `STABLE` RPC `compute_project_readiness_metrics`; `POST` uses transactional RPC `record_readiness_assessment`. Syncing `projects.status` `'in_review' <-> 'ready'` inside `POST /api/readiness` guarantees `'archived'` projects are never overwritten.
- **Impact on Existing DB RPCs & TypeScript Contracts:** Zero DB RPC changes (`compute_project_readiness_metrics` & `record_readiness_assessment` already exist). Adds `getReadiness(ctx, projectId)` alongside `assessProject(ctx, projectId)` on `ReadinessService` ([`src/services/types.ts`](../../src/services/types.ts)).
- **Implementation Complexity:** Low–Medium.
- **Recommended Option:** **Option A (Strict Non-Mutating `GET /api/readiness`; `POST /api/readiness` persists snapshot via `record_readiness_assessment` and syncs non-archived `'in_review' <-> 'ready'` `projects.status` + `readiness_score`).**
- **Reason for Recommendation:** Eliminates `GET` side-effect mutations and duplicate snapshot bloat while giving dashboards/panels accurate live metrics on load and authoritative persisted state on explicit assessment.
- **Timing / Gating:** **Must resolve before `P4.10`** (deferrable during `P4.1`–`P4.9`).

---

### Decision D05 (Plan `#5`): Checklist Task Creation Mode (`POST /api/tasks`, `P4.9`)

- **Exact Question:** Should `POST /api/tasks` only support single manual task creation (`createChecklistTaskInputSchema`) or also support batch auto-generation from all `'approved'` requirements?
- **Available Alternatives:**
  1. **Option A (Manual Single-Task Default + Deferred/Optional Deterministic Batch Action):** Ship `POST /api/tasks` supporting `createChecklistTaskInputSchema` cleanly in `P4.9` MVP, and optionally add a discriminated `action: "generate_from_approved"` (idempotent per requirement / non-duplicative starter task generator) without breaking the default single-task payload.
  2. **Option B (Manual Single-Task Only):** Strictly single `CreateChecklistTaskInput` forever.
  3. **Option C (Mandatory AI-Generated Tasks):** Call Gemini to generate checklist subtasks.
- **Advantages & Disadvantages:** Option C adds AI latency, cost, and hallucination risk to downstream execution checklists when approved requirements already contain structured `title`, `description`, `category`, and `weightedScore`. Option A keeps `POST /api/tasks` 100% compatible with existing [`createChecklistTaskInputSchema`](../../src/lib/validation/checklist.ts) while enabling deterministic batch starter tasks (`1` task per approved requirement that lacks one) either in `P4.9` or post-MVP UI without breaking contracts.
- **Security & Data-Integrity Implications:** Database trigger `enforce_checklist_requirement_approved` blocks every insert referencing a non-`'approved'` requirement uniformly whether single or batch.
- **Impact on Existing DB RPCs & TypeScript Contracts:** None required for single-task (`checklistService.createTask`). Optional batch mode requires a second union branch in `POST /api/tasks` and `ChecklistService.generateFromApprovedRequirements`.
- **Implementation Complexity:** Low (single-task), Medium (with deterministic deduplicated batch generation).
- **Recommended Option:** **Option A (Ship manual single-task `POST /api/tasks` first matching `createChecklistTaskInputSchema`; include/defer deterministic `generate_from_approved` batch action cleanly).**
- **Reason for Recommendation:** Avoids scope creep and AI latency on critical path while directly honoring existing contracts and leaving a zero-breaking path for one-click checklist generation.
- **Timing / Gating:** **Single-task behavior confirmed; batch generation can be deferred to end of `P4.9` or post-MVP.**

---

### Decision D06 (Plan `#6`): `ServiceContext` & Authenticated SSR Supabase Client Injection (`P4.1`)

- **Exact Question:** Should `ServiceContext` ([`src/services/types.ts`](../../src/services/types.ts)) receive an instantiated authenticated `SupabaseClient<Database>` (from `requireAuthenticatedUser()`), or should each service method call `createSupabaseServerClient()` lazily?
- **Available Alternatives:**
  1. **Option A (Inject `supabase` on `ServiceContext`):** Update `requireAuthenticatedUser()` ([`src/lib/auth/session.ts`](../../src/lib/auth/session.ts)) to return `{ ok: true, user, supabase }` and include `supabase: SupabaseClient<Database>` (or `SupabaseClient<Database>` wrapper) on `ServiceContext` (optional fallback `createSupabaseServerClient()` only if omitted in non-route SSR Server Component callers).
  2. **Option B (Keep `ServiceContext = { userId }` and Call `createSupabaseServerClient()` Inside Services):** Every service method resolves `await createSupabaseServerClient()` on its own.
- **Advantages & Disadvantages:** Option B keeps [`src/services/types.ts`](../../src/services/types.ts) untouched, **but** forces every service call to re-read Next.js `cookies()`, re-instantiate SSR clients, and makes unit-testing service classes without `next/headers` mocks painful! Option A creates the SSR client **once per HTTP request** (alongside `auth.getUser()`), makes all 9 services pure functions over `(ctx: ServiceContext, ...)` that are trivial to unit-test with mocked `supabase` clients, and enforces explicitly that every DB call carries the caller's verified JWT!
- **Security & Data-Integrity Implications:** Strong security advantage: prevents services from importing [`createSupabaseAdminClient()`](../../src/lib/supabase/server.ts), eliminates unauthenticated client ambiguity, and ensures `auth.uid()` matches `ctx.userId` on every query and `SECURITY DEFINER` RPC. Never reuse a `ServiceContext` across requests or store in module singletons.
- **Impact on Existing DB RPCs & TypeScript Contracts:** Zero DB changes. Minor signature update in `requireAuthenticatedUser()` (`src/lib/auth/session.ts`), `ServiceContext` (`src/services/types.ts`), and 8 existing route calls passing `{ userId: auth.user.id, supabase: auth.supabase }` (and updating [`tests/integration/api-routes.test.ts`](../../tests/integration/api-routes.test.ts) stubs if needed during `P4.1`).
- **Implementation Complexity:** Low.
- **Recommended Option:** **Option A (Inject per-request SSR `supabase: SupabaseClient<Database>` on `ServiceContext` from `requireAuthenticatedUser()`).**
- **Reason for Recommendation:** Eliminates duplicated SSR client instantiation, unlocks fast deterministic service unit testing, and architecturally guarantees every query uses the authenticated user JWT rather than `service_role`.
- **Timing / Gating:** **Must resolve before `P4.1`** (foundation for every service milestone `P4.2`–`P4.10`).

---

### Decision D07 (Plan `#7`): Guarding Direct `projects.status` & `projects.readiness_score` Updates (`P4.2` / `P4.10`)

- **Exact Question:** Because `authenticated` holds `UPDATE` privilege on `projects` with no SQL trigger protecting `projects.status` or `projects.readiness_score`, should Phase 4 enforce lifecycle/score integrity strictly at the Next.js API layer, or add a PostgreSQL migration (`000009`) guarding those columns?
- **Available Alternatives:**
  1. **Option A (API-Layer Allowlist in Phase 4 + Optional Pre-Prod Trigger Migration Later):** `updateProjectInputSchema` & `SupabaseProjectService.updateProject()` allow updating only `name`, `clientName`, `summary`, `rawInputText`, and explicit user transitions (`'archived'` or unarchival if permitted); `readiness_score` and `'analyzing'` transitions remain non-editable via `PATCH /api/projects/[id]`. Defer adding a GUC-guarded SQL trigger (`000009`) to post-Phase-4 hardening if direct Supabase REST browser access is ever granted to end users.
  2. **Option B (Author Migration `000009` Now):** Add a `BEFORE UPDATE` trigger on `projects` blocking direct changes to `readiness_score` and system statuses (`'analyzing'`) unless a GUC is set by trusted RPCs (`claim_analysis_run`, `complete_analysis_run_persistence`, `fail_analysis_run`, `record_readiness_assessment`).
- **Advantages & Disadvantages:** Option B closes a theoretical bypass if an authenticated user ever obtained their raw Supabase JWT + anon key and called PostgREST directly (`/rest/v1/projects`) to forge `readiness_score = 100` or jump `status = 'ready'`. **However**, adding migration `000009` right now also requires updating `claim_analysis_run`, `complete_analysis_run_persistence`, `fail_analysis_run`, and `record_readiness_assessment` to set a GUC, and re-running live DB security/migration parity tests before Phase 4 even starts! Note also that Next.js App Router handles mutations server-side through SSR cookies, while BriefReady does NOT ship direct browser `.from('projects').update(...)` calls. Option A delivers Phase 4 cleanly while keeping `000009` clearly tracked as pre-production defense-in-depth if direct client PostgREST writes remain exposed!
- **Security & Data-Integrity Implications:** Real risk if end users extract Supabase `anon` key + SSR cookie token and call Supabase PostgREST directly outside Next.js routes: `projects.status` and `projects.readiness_score` could be altered directly. Downstream security invariants (brief generation, checklist creation, readiness calculation) do **NOT** trust `projects.readiness_score` or `projects.status` as authorization gates — they re-query `requirements.approval_status = 'approved'`, `compute_project_readiness_metrics`, and triggers! Thus forgiving Option A during Phase 4 never compromises brief/checklist integrity, while adding a SQL column/GUC trigger pre-production eliminates cosmetic score/status tampering.
- **Impact on Existing DB RPCs & TypeScript Contracts:** Option A: zero DB changes (`P4.2` restricts `updateProjectInputSchema` / column updates). Option B: requires migration `000009` modifying 4 existing RPCs plus a new project lifecycle RPC/trigger.
- **Implementation Complexity:** Option A: Low. Option B: High (SQL trigger + 4 RPC updates + full re-verification).
- **Recommended Option:** **Option A for Phase 4 (`PATCH /api/projects/[id]` column allowlist excluding `readinessScore` and `'analyzing'`); schedule DB trigger hardening (`000009`) as a pre-production security milestone rather than blocking `P4.1`.**
- **Reason for Recommendation:** Downstream security gates (requirements approval, evidence provenance, checklist trigger, readiness metric computation) are already DB-enforced independently of `projects.status`/`readiness_score`, so avoiding invasive RPC rewrites keeps verified migrations `000001`–`000008` stable during integration while documenting the pre-prod trigger clearly.
- **Timing / Gating:** **Can be deferred cleanly for `000009` trigger; API allowlist rule resolved in `P4.2`.**

---

### Decision D08 (Plan `#8`): Validating the Six `NOT VALID` Check Constraints (`P4.1` / `P4.11`)

- **Exact Question:** Six `CHECK` constraints in `ubgompdlvsubvhatafao` are marked `NOT VALID` (`chk_requirements_title_nonempty`, `chk_requirements_description_nonempty`, `chk_requirement_evidence_source_label_nonempty`, `chk_requirement_evidence_excerpt_nonempty`, `chk_clarification_responses_text_nonempty` from `000006`, plus `chk_requirement_evidence_clarification_requires_response` from `000003`). Should Phase 4 validate them now or leave them as-is?
- **Available Alternatives:**
  1. **Option A (Leave `NOT VALID` During Phase 4; Defer `VALIDATE CONSTRAINT` to Pre-Prod):** Keep migrations `000001`–`000008` untouched.
  2. **Option B (Run `VALIDATE CONSTRAINT` Migration Now):** Validate all 6 constraints immediately in a new migration.
- **Advantages & Disadvantages:** In PostgreSQL, `NOT VALID` CHECK constraints **already validate 100% of new `INSERT` and `UPDATE` rows** (Phase 3.3.3 already confirmed enforcement on new writes). Leaving them `NOT VALID` avoids touching historical rows (including any retained test rows) and requires zero database changes now.
- **Security & Data-Integrity Implications:** Zero security risk for all Phase 4 writes (every insert/update is strictly checked). Running `VALIDATE CONSTRAINT` later fails if any pre-000006 synthetic/legacy row contains legacy invalid values (like empty text before migration hardening).
- **Impact on Existing DB RPCs & TypeScript Contracts:** Zero impact either way.
- **Implementation Complexity:** Option A: Zero. Option B: Low (if legacy rows clean), Medium (if legacy backfill needed).
- **Recommended Option:** **Option A (Leave `NOT VALID` during Phase 4; defer `VALIDATE CONSTRAINT` to pre-production database launch hygiene).**
- **Reason for Recommendation:** All runtime writes are already protected without risking failures against intentionally retained Phase 3.3.3 synthetic records or adding unnecessary migrations right now.
- **Timing / Gating:** **Deferrable (`no action needed before P4.1`–`P4.11`).**

---

### Decision D09 (Plan `#9`): Archive-Only Project Lifecycle (`no DELETE` & `ON DELETE RESTRICT`) (`P4.2` / `P4.11`)

- **Exact Question:** `authenticated` has `SELECT, INSERT, UPDATE` only (no `DELETE` privilege on `projects`), [`src/app/api/projects/[projectId]/route.ts`](../../src/app/api/projects/[projectId]/route.ts) has only `GET` and `PATCH`, and child tables (`analysis_runs`, `clarification_questions`) carry `ON DELETE RESTRICT` audit FKs. Should BriefReady confirm archive-only project lifecycle (`PATCH` `status = 'archived'`) or implement project `DELETE`?
- **Available Alternatives:**
  1. **Option A (Confirm Archive-Only Lifecycle):** Users retire projects via `PATCH /api/projects/[projectId]` (`{ status: "archived" }`). Active listings filter out `'archived'` by default (or allow `status=archived` filter). No `DELETE` route or table privilege added.
  2. **Option B (Add Conditional `DELETE /api/projects/[projectId]` + DB Privilege/RPC):** Grant/implement `delete_draft_project` RPC for `draft` projects with zero runs, while still blocking projects that have runs (`409`).
- **Advantages & Disadvantages:** Option A matches existing PostgreSQL privileges (`0` migrations), preserves full auditability/provenance (`analysis_runs`, approved `clarification_responses`), matches existing route handlers (`GET`/`PATCH` only), and mirrors [`archiveProjectInputSchema`](../../src/lib/validation/project.ts)! Option B adds complexity and inconsistent UX where some projects delete and others fail with `409`.
- **Security & Data-Integrity Implications:** Preserves `ON DELETE RESTRICT` forensic provenance and guarantees `claim_analysis_run` blocks running new analyses on `'archived'` projects (`[CONFLICT]`). Note: `P4.2` MUST enforce an explicit check preventing casual `PATCH` unarchival unless intended, and UI should provide an "Archive Project" control.
- **Impact on Existing DB RPCs & TypeScript Contracts:** Zero DB changes. Matches [`archiveProjectInputSchema`](../../src/lib/validation/project.ts) & [`src/app/api/projects/[projectId]/route.ts`](../../src/app/api/projects/[projectId]/route.ts).
- **Implementation Complexity:** Low (already aligned with current contracts).
- **Recommended Option:** **Option A (Confirm archive-only project lifecycle via `PATCH /api/projects/[projectId]` with `status: "archived"`).**
- **Reason for Recommendation:** 100% consistent with existing DB grants (`000001`–`000008`), `src/app/api/projects/[projectId]/route.ts`, `archiveProjectInputSchema`, and audit/provenance invariants.
- **Timing / Gating:** **Must resolve before `P4.2`** (confirms no `DELETE` route needs to be built in `P4.2`).

---

### Decision D10 (Plan `#10`): `createRequirementInputSchema` `code` & AI Fields (`P4.6`)

- **Exact Question:** [`createRequirementInputSchema`](../../src/lib/validation/requirement.ts) requires client `code` (`max 40`) and lacks `factorRationales` & `ambiguityNotes`, whereas `create_requirement_with_evidence` allocates `REQ-###` server-side and accepts `p_factor_rationales` and `p_ambiguity_notes`. How should the contract be updated?
- **Available Alternatives:**
  1. **Option A (Make `code` Optional/Omitted from Creation Input + Add `factorRationales` & `ambiguityNotes` + Require Non-AI Evidence):** Remove `code` from required inputs on `createRequirementInputSchema` (either omit completely or accept optional/ignored cleanly) so `create_requirement_with_evidence` owns `REQ-###` monotonically; add optional `factorRationales` & `ambiguityNotes`, and require `evidence` matching `client_instruction` / manual schema (`transcript | document | email | note`).
  2. **Option B (Keep `code` Required in Schema, Silently Ignore It Server-Side):** Avoids breaking client stubs passing dummy `code`.
- **Advantages & Disadvantages:** Option B confuses API consumers when the returned `Requirement.code` (`REQ-004`) silently disagrees with what they submitted (`REQ-999`). Option A makes the API contract honest, prevents duplicate/colliding `REQ-###` race bugs, and exposes all parameters supported by `create_requirement_with_evidence`.
- **Security & Data-Integrity Implications:** Prevents client `code` spoofing/collisions and enforces at least 1 grounded manual evidence item matching `create_requirement_with_evidence` expectations (or allows empty `[]` if RPC permits, though domain invariants strongly favor requiring client-instruction evidence on manual requirements). Check `create_requirement_with_evidence` in `000006`: `p_evidence jsonb DEFAULT '[]'` — requiring `.min(1)` on UI/API or matching RPC behavior cleanly.
- **Impact on Existing DB RPCs & TypeScript Contracts:** Zero DB changes. Updates [`createRequirementInputSchema`](../../src/lib/validation/requirement.ts) and [`tests/unit/contracts.test.ts`](../../tests/unit/contracts.test.ts) if contracts test enforces old fields (check contract tests before modifying in `P4.6`).
- **Implementation Complexity:** Low.
- **Recommended Option:** **Option A (Remove required `code` — make omitted or optional-deprecated — and add optional `factorRationales` & `ambiguityNotes` on `createRequirementInputSchema`).**
- **Reason for Recommendation:** Aligns TypeScript validation directly with server-allocated `REQ-###` ownership in `create_requirement_with_evidence` and prevents silent field discarding.
- **Timing / Gating:** **Must resolve before `P4.6`**.

---

### Decision D11 (Plan `#11`): `requirementApprovalActionSchema` `clearNotes` Behavior (`P4.6`)

- **Exact Question:** [`requirementApprovalActionSchema`](../../src/lib/validation/requirement.ts) sends `{ requirementId, approvalStatus, reviewerNotes? }` without `clearNotes`, whereas `review_requirement_approval` accepts `p_clear_notes boolean DEFAULT false`. How should clearing reviewer notes be represented?
- **Available Alternatives:**
  1. **Option A (Support Explicit `clearNotes?: boolean` + Treat Explicit `reviewerNotes: null` as Clear):** Add optional `clearNotes: z.boolean().optional()` to `requirementApprovalActionSchema`, and pass `p_clear_notes: Boolean(input.clearNotes || input.reviewerNotes === null || input.reviewerNotes === "")` to `review_requirement_approval`, preserving existing notes when `reviewerNotes` is `undefined`.
  2. **Option B (Implicit via `reviewerNotes: null` Only):** No schema change; treat `null` as `p_clear_notes = true` and `undefined` as `false`.
- **Advantages & Disadvantages:** Option A keeps full backwards compatibility with `reviewerNotes?: string | null` while providing an unambiguous `clearNotes` boolean for UI toggle clarity and contract precision. Option B saves one boolean field cleanly if JSON explicitly sends `null` vs omitting the key.
- **Security & Data-Integrity Implications:** Zero security risk; clarifies audit-note retention cleanly when moving between `needs_revision`, `rejected`, and `approved`.
- **Impact on Existing DB RPCs & TypeScript Contracts:** Zero DB changes. Non-breaking optional field addition to `requirementApprovalActionSchema`.
- **Implementation Complexity:** Low.
- **Recommended Option:** **Option A (Add optional `clearNotes?: boolean`, plus infer `p_clear_notes = true` when `reviewerNotes === null || reviewerNotes === ""`).**
- **Reason for Recommendation:** Preserves 100% backwards compatibility with existing schema callers while mapping both explicit UI intent and JSON `null` semantics accurately onto `p_clear_notes`.
- **Timing / Gating:** **Must resolve before `P4.6`** (low-risk confirmation).

---

### Decision D12 (Plan `#12`): `generateBriefInputSchema` `includeUnresolvedBlockers` Gating (`P4.8`)

- **Exact Question:** [`generateBriefInputSchema`](../../src/lib/validation/brief.ts) defines `includeUnresolvedBlockers: z.boolean().default(true)`, currently dropped by [`src/app/api/brief/route.ts`](../../src/app/api/brief/route.ts). What exact behavior should occur when `includeUnresolvedBlockers === false` vs `true`?
- **Available Alternatives:**
  1. **Option A (Strict Blocker Gate on `false`; Snapshot Unresolved Section on `true`):**
     - First pass `includeUnresolvedBlockers` cleanly to `briefService.generateBrief`.
     - Require `>= 1` `'approved'` requirement regardless (`422 UNPROCESSABLE_ENTITY` if none).
     - When `includeUnresolvedBlockers === false`: check `compute_project_readiness_metrics`; if `openMissingInfoCount > 0 || pendingClarificationReviewCount > 0`, fail closed with `DomainInvariantError` -> `422 UNPROCESSABLE_ENTITY` (blocking draft brief generation until ambiguities are resolved!).
     - When `includeUnresolvedBlockers === true`: allow generating a working brief snapshot of `'approved'` requirements while recording `unresolved_missing_info_ids` in `create_requirement_brief_version` and populating an `open_questions` section with those unresolved items!
  2. **Option B (`false` Generates Anyway While Omitting `open_questions` Section):** Generates brief even with open blockers, hiding `unresolved_missing_info_ids` (`'{}'`).
- **Advantages & Disadvantages:** Option B hides critical unresolved risks from an exported engineering brief even though blockers exist — creating dangerous scope assumptions! Option A makes `includeUnresolvedBlockers: false` mean "strictly refuse to emit a brief while open blockers remain" (ideal for client sign-off / final brief generation), while `true` clearly documents open risks in `open_questions` + `unresolved_missing_info_ids`.
- **Security & Data-Integrity Implications:** Under BOTH cases, unapproved requirements (`pending`, `needs_revision`, `rejected`, `superseded`) and unapproved clarification responses MUST NEVER be included in brief sections (`create_requirement_brief_version` validates `approved_requirement_ids` server-side!).
- **Impact on Existing DB RPCs & TypeScript Contracts:** Zero DB changes (`create_requirement_brief_version` already takes `p_unresolved_missing_info_ids uuid[]`). Updates `BriefService.generateBrief` signature ([`src/services/types.ts`](../../src/services/types.ts)) and [`src/app/api/brief/route.ts`](../../src/app/api/brief/route.ts) call site.
- **Implementation Complexity:** Low.
- **Recommended Option:** **Option A (Fail closed with `422` when `includeUnresolvedBlockers === false` and open blockers exist; include `open_questions` + `unresolved_missing_info_ids` when `true`).**
- **Reason for Recommendation:** Gives `includeUnresolvedBlockers` real safety value instead of creating misleading briefs that silently conceal unresolved project risks.
- **Timing / Gating:** **Must resolve before `P4.8`**.

---

### Decision D13 (Plan `#13`): Brief `status` Validation & Section ID Contract (`P4.8`)

- **Exact Question:** [`updateBriefSectionInputSchema`](../../src/lib/validation/brief.ts) omits `status` and validates `sectionId: uuidSchema`, whereas `update_requirement_brief_section` takes `p_section_id text` and updates **brief-level** `requirement_briefs.status` (`draft | ready_for_review | finalized`). What should Phase 4 enforce?
- **Available Alternatives:**
  1. **Option A (Brief-Level `status` Optional Parameter + UUID Section IDs + Immutable `finalized` Version Rule):**
     - Ensure `generateBrief` generates RFC-4122 `crypto.randomUUID()` strings for every `sections[].id` (matching both `briefSectionSchema.id: uuidSchema` and `updateBriefSectionInputSchema.sectionId: uuidSchema`).
     - Add optional `status: briefStatusSchema.optional()` (`draft | ready_for_review | finalized`) to `updateBriefSectionInputSchema` mapping to `update_requirement_brief_section.p_status`.
     - Guard edits in `BriefService.updateSection`: once a brief version reaches `status === 'finalized'`, reject text edits (`409 CONFLICT` — "Finalized briefs are immutable; generate a new brief version instead"), while permitting `ready_for_review` <-> `draft` and transition into `finalized` (unless unlocked back via explicit policy).
  2. **Option B (Allow Mutating `finalized` Briefs Freely):** Keeps `finalized` merely a label.
- **Advantages & Disadvantages:** Option A preserves audit immutability of client-signed/finalized versions (requiring `POST /api/brief` for `v2` if edits happen later) and guarantees `uuidSchema` never rejects generated section IDs! Option B weakens versioned brief integrity.
- **Security & Data-Integrity Implications:** Protects approved/finalized deliverable history from silent post-signoff tampering.
- **Impact on Existing DB RPCs & TypeScript Contracts:** Zero DB changes (or optionally note DB `update_requirement_brief_section` doesn't block `finalized` directly — application check handles it cleanly in Phase 4). Updates `updateBriefSectionInputSchema` (`content` optional when only updating `status`? Good UX refinement: allow `title?`, `content?`, `status?` with `.refine(...)` requiring at least one field, or keep `content` optional alongside `status`!).
- **Implementation Complexity:** Low.
- **Recommended Option:** **Option A (Optional `status` on `updateBriefSectionInputSchema`, UUID `sections[].id` generation, and immutable `'finalized'` brief versions requiring a new `POST /api/brief` version for later edits).**
- **Reason for Recommendation:** Aligns Zod schemas cleanly with `create_requirement_brief_version` / `update_requirement_brief_section` and turns brief versioning into real audit history.
- **Timing / Gating:** **Must resolve before `P4.8`**.

---

### Decision D14 (Plan `#14`): `createChecklistTaskInputSchema` `importanceScore` & `dueDate` (`P4.9`)

- **Exact Question:** `public.checklist_tasks.importance_score` is `NOT NULL numeric(4,2)` with no SQL default, while [`createChecklistTaskInputSchema`](../../src/lib/validation/checklist.ts) omits `importanceScore`, and `dueDate` allows arbitrary `.max(40)` strings rather than `YYYY-MM-DD`. How should `importanceScore` and `dueDate` be supplied and validated?
- **Available Alternatives:**
  1. **Option A (Derive `importanceScore` Server-Side from Approved Requirement; Optional Override + Strict `YYYY-MM-DD` `dueDate`):** Query the target `requirementId` row (confirming owned & `'approved'`), read its `weighted_importance_score`, and default `importance_score` automatically unless an optional validated `importanceScore` (`0..10`, max 2 decimals) is supplied. Enforce `YYYY-MM-DD` regex + real calendar validity on `dueDate` in both `createChecklistTaskInputSchema` and `updateChecklistTaskInputSchema`, plus optional `importanceScore` on update.
  2. **Option B (Make `importanceScore` Mandatory in Client `POST /api/tasks` Payload):** Breaks clients/tests built against existing `CreateChecklistTaskInput` shape.
- **Advantages & Disadvantages:** Option A maintains 100% compatibility with `createChecklistTaskInputSchema`, guarantees checklist priority inherits the requirement's deterministic importance score (`0` missing scores), and eliminates `22007 invalid input syntax for type date` database errors via strict `YYYY-MM-DD` validation!
- **Security & Data-Integrity Implications:** Verifying target `requirementId` belongs to the same owned project + `'approved'` reinforces trigger `enforce_checklist_requirement_approved` cleanly and returns helpful `404` / `422` errors.
- **Impact on Existing DB RPCs & TypeScript Contracts:** Zero DB changes (`checklist_tasks` uses `INSERT`/`UPDATE` via RLS + trigger). Adds strict date validation and optional `importanceScore` to [`src/lib/validation/checklist.ts`](../../src/lib/validation/checklist.ts).
- **Implementation Complexity:** Low.
- **Recommended Option:** **Option A (Server-derived default `importance_score` from target approved requirement + optional validated override + strict `YYYY-MM-DD` `dueDate` check).**
- **Reason for Recommendation:** Prevents `NOT NULL` failures without breaking existing `CreateChecklistTaskInput` callers, and ties engineering task importance cleanly to requirement importance scoring.
- **Timing / Gating:** **Must resolve before `P4.9`**.

---

### Decision D15 (Plan `#15`): Serverless Timeout Budget & Execution Architecture (`P4.3` / `P4.4`)

- **Exact Question:** Given max `10` sources (`180k` aggregate chars), `N + 2` sequential Gemini calls (`30s` default timeout each -> up to `360s` worst case), `300s` default claim lease, and unconfigured deployment `maxDuration`, what execution architecture should Phase 4 adopt for `POST /api/analysis`?
- **Available Alternatives:**
  1. **Option A (Bounded Synchronous MVP with Bounded Stage A Concurrency + Stage Lease Heartbeats + Explicit `maxDuration`):** Keep Milestone 1.2's synchronous leased DB contract (`running | completed | failed`, zero queue migration), parallelize independent Stage A source extractions with bounded concurrency (`2–3`), call `renew_analysis_run_lease` between Stage A/B/C, start with a tighter initial lease (`120–150s`), add remaining wall-clock budget checks + `export const maxDuration` calibrated to verified deployment settings, and enforce an optional configurable sync source cap (`MAX_SYNC_ANALYSIS_SOURCES`) if verified platform `maxDuration` cannot safely cover 10 sources.
  2. **Option B (Immediate Async Queue Worker Migration):** Build external durable queue + `queued`/`cancelled` DB migration (`000009`) + `GET /api/analysis` polling + UI rewrite in Phase 4.
  3. **Option C (Unmodified Serial Synchronous Loop):** Run 12 serial Gemini calls with 300s initial lease and no renewals.
- **Advantages & Disadvantages:** Option C leaves `10`-source runs highly exposed to gateway timeouts and 5-minute orphan lockouts. Option B guarantees limitless multi-minute execution for giant batches **but** injects a multi-week queue-infrastructure, DB-migration, and frontend-polling rewrite into Phase 4 when `src/types/enums.ts` explicitly excluded queued states for Milestone 1.2! Option A cuts 10-source sequential waves by ~50% (`12` waves -> `6` waves), halves typical `3`-source runtime (`5` -> `3` waves), slashes crash recovery lock time (`300s` -> `~120s`), uses verified RPCs (`renew_analysis_run_lease`), and remains forward-compatible with async workers in Phase 5 if hosting limits mandate it.
- **Security & Data-Integrity Implications:** Bounded Stage A concurrency keeps identical source attribution, Stage B sanitized candidate classification, Stage C gap analysis, and Stage E exact substring grounding (`0` accuracy or grounding compromise). Lease renewal + short initial lease minimize lock starvation without allowing split-brain writes (`(claimToken, attemptNumber)` fencing rejects stale workers).
- **Impact on Existing DB RPCs & TypeScript Contracts:** Zero DB RPC changes (`claim_analysis_run` & `renew_analysis_run_lease` already support `p_lease_seconds` and `p_extend_seconds`). Adds optional lease/heartbeat callback or stage split hooks in [`analyze-requirements.ts`](../../src/lib/ai/analyze-requirements.ts) and `maxDuration` export in [`src/app/api/analysis/route.ts`](../../src/app/api/analysis/route.ts).
- **Implementation Complexity:** Medium (vs High/Very High for full queue rewrite).
- **Recommended Option:** **Option A (Bounded Synchronous MVP with Concurrent Stage A, Stage-Boundary `renew_analysis_run_lease` Heartbeats, Shorter Initial Lease, and Platform-Calibrated `maxDuration` / Source Cap) — contingent on checking the deployment settings listed in Section 2B.**
- **Reason for Recommendation:** Solves the immediate `12`-sequential-call latency bottleneck and crash-lockout window directly within the audited schema and RPC design, avoiding premature distributed queue infrastructure unless verified deployment settings cannot accommodate multi-source `maxDuration`.
- **Timing / Gating:** **Must resolve before `P4.3` / `P4.4`** (verify Vercel plan & `maxDuration` before setting numeric route constants).

---

### Decision D16 (Plan `#16`): Large Hydrated Read Payloads & Pagination Bounds (`P4.5`–`P4.7`)

- **Exact Question:** Should `GET /api/requirements` and `GET /api/clarifications` bound hydrated queries (`requirements + evidence + clarificationIds` and `questions + responses`) with pagination defaults/maximums?
- **Available Alternatives:**
  1. **Option A (Support Optional `page`/`pageSize` Pagination with Bounded Safety Cap while Preserving Current Array Keys):** Accept optional `page`/`pageSize` query params (`paginationQuerySchema`, max `100`, safe bounded default e.g. `100` or opt-in pagination meta alongside existing `requirements` / `clarifications` arrays so existing callers aren't broken when not paginating small projects, while bounding DB/JSON size on massive projects). Also add `GET /api/projects` filtering (`projectId`, `status`, `page`, `pageSize` already defined on `projectQuerySchema`).
  2. **Option B (Unbounded `SELECT *` Across All Project Children):** Works on small briefs, degrades at scale.
- **Advantages & Disadvantages:** Option A protects serverless memory and JSON latency on large projects while preserving clean 1-call workspace loading for normal-sized projects (`<= 100` requirements) and full backward compatibility.
- **Security & Data-Integrity Implications:** All child hydration queries (`requirement_evidence` by `requirement_id IN (...)`, `clarification_responses` by `question_id IN (...)`) stay RLS-scoped (`owner_id = auth.uid()`) and index-backed. Ensure `requirements` pagination keeps consistent deterministic sorting (`weighted_importance_score DESC, code ASC`).
- **Impact on Existing DB RPCs & TypeScript Contracts:** Zero DB changes. Optional `pagination` inside `meta` or `data` cleanly matches [`paginationMetaSchema`](../../src/lib/validation/common.ts).
- **Implementation Complexity:** Low.
- **Recommended Option:** **Option A (Enforce `projectQuerySchema` on `GET /api/projects` and bounded optional `paginationQuerySchema` with safe max `pageSize <= 100` on `/api/requirements` & `/api/clarifications`).**
- **Reason for Recommendation:** Prevents unbounded DB/JSON payloads without breaking starter UI single-project fetches.
- **Timing / Gating:** **Confirm before `P4.6` / `P4.7`** (trivial to include alongside `GET` query builders).

---

### Decision D17 (Plan `#17`): Retention of the `29` Phase 3.3.3 Synthetic Records & Test Isolation Policy (`P4.2`–`P4.11`)

- **Exact Question:** How should Phase 4 live tests interact with `ubgompdlvsubvhatafao`, given `29` isolated synthetic records (`2` `@example.test` auth users, `2` archived projects, `25` child rows) are intentionally retained for now?
- **Available Alternatives:**
  1. **Option A (Strict Per-Run Isolation + Explicit Retention Rule):** Do **not** delete or modify the `29` retained Phase 3.3.3 rows, and do **not** make cleanup a prerequisite for Phase 4. Every live integration or E2E run provisions isolated ephemeral test users with unique identifiers (e.g., `p4-int-<timestamp>-<random>@example.test`), unique project names, and unique `Idempotency-Key` values, and tears down only rows created by its own `userId`/`projectId` (or archives non-deletable test projects when testing `ON DELETE RESTRICT` chains cleanly) while respecting all FK and RLS boundaries.
  2. **Option B (Delete Retained Records Prior to Phase 4):** Explicitly rejected per Step 4.1 policy.
- **Advantages & Disadvantages:** Option A respects RLS multi-tenant isolation naturally — if User A's live integration test breaks because User X's archived fixture exists in Postgres, that would itself reveal an RLS leak! Testing cleanly alongside retained fixtures actually **validates real multi-tenant coexistence** under RLS and FK constraints!
- **Security & Data-Integrity Implications:** Zero weakening of FKs or security rules; isolates tests strictly by authenticated user ownership (`auth.uid()`).
- **Impact on Existing DB RPCs & TypeScript Contracts:** Zero DB/contract changes; replaces erroneous pre-test cleanup notes in [`phase-4-integration-plan.md`](phase-4-integration-plan.md) (already corrected!).
- **Implementation Complexity:** Low.
- **Recommended Option:** **Option A (Intentionally retain the `29` Phase 3.3.3 rows; isolate all future tests with unique identifiers & user-scoped cleanup/archival).**
- **Reason for Recommendation:** Preserves verified forensic fixtures cleanly, eliminates unnecessary manual DB cleanup blocking Phase 4, and forces integration tests to respect authentic multi-tenant RLS isolation.
- **Timing / Gating:** **Active immediately (policy finalized in Step 4.1; applies from `P4.2` onward).**

---

### Decision D18 (Plan `#18`): Live Integration Test Execution Strategy (`P4.11`)

- **Exact Question:** [`tests/integration/api-routes.test.ts`](../../tests/integration/api-routes.test.ts) currently runs mocked tests via `npm test` (`vitest run`). How should live Supabase integration tests against `ubgompdlvsubvhatafao` be structured and gated?
- **Available Alternatives:**
  1. **Option A (Dedicated Env-Gated Live Suite + Separate Optional Script):** Keep `npm test` (`npm run verify`) 100% offline/deterministic using mocked Supabase/Gemini dependencies so local/CI checks stay fast and secret-free. Add `tests/integration/live/*.test.ts` (or env-gated `describe.runIf(process.env.BRIEFREADY_RUN_LIVE_TESTS === "true")`) requiring test-user credentials or isolated auth provisioning via env config, using unique run IDs and strict self-contained cleanup/archival.
  2. **Option B (Run Live Supabase Calls Inside Default `npm test`):** Breaks offline/sandboxed CI and slows developer loops.
- **Advantages & Disadvantages:** Option A protects `npm run verify` determinism and keeps network/DB tests explicit and opt-in while delivering real full-stack DB/RPC verification against `ubgompdlvsubvhatafao` before merge.
- **Security & Data-Integrity Implications:** Never embed credentials or `SUPABASE_SERVICE_ROLE_KEY` in repo test files; authenticate test users cleanly via Supabase Auth (`signInWithPassword` / ephemeral user creation outside `public.*` if needed, or dedicated test-account env vars) using user JWTs to exercise true RLS.
- **Impact on Existing DB RPCs & TypeScript Contracts:** Zero DB changes. Small additive Vitest suite under `tests/integration/`.
- **Implementation Complexity:** Medium.
- **Recommended Option:** **Option A (Env-gated opt-in live integration suite against `ubgompdlvsubvhatafao`, separate from offline `npm run verify`).**
- **Reason for Recommendation:** Preserves fast, deterministic CI/offline `npm run verify` while giving full live coverage across all `8` routes and `13` client RPCs before release.
- **Timing / Gating:** **Can be deferred to `P4.11`** (individual milestone PRs can verify mocked integration + optional targeted live checks along the way).

---

### Decision D19 (Plan `#19`): Concurrent & Crash-Recovery Fault Injection Testing (`P4.3`–`P4.5`)

- **Exact Question:** Where and how should BriefReady test idempotency races, expired lease reclaim, stale `claimToken` fencing, and Gemini mid-run crash recovery (`fail_analysis_run`)?
- **Available Alternatives:**
  1. **Option A (Two-Tier Testing: Deterministic Fault Injection in `P4.3`–`P4.5` Unit/Route Tests + Real Two-Worker Race Test in `P4.11`):** Test every state machine edge (`claim -> throw -> fail_analysis_run`, expired lease mock, fenced `[CONFLICT]` abort, `HTTP 504`/`502` translation) deterministically during `P4.3`–`P4.5`, then run a live concurrent `Promise.all` two-request `Idempotency-Key` race + SQL-simulated lease-expiration test in `P4.11`.
  2. **Option B (Manual Smoke Testing Only):** High regression risk on concurrency/fencing bugs.
- **Advantages & Disadvantages:** Option A catches regression bugs immediately as `P4.3`–`P4.5` are written without waiting for `P4.11` and verifies actual PostgreSQL row locks (`FOR UPDATE`) in `P4.11`.
- **Security & Data-Integrity Implications:** Directly verifies invariants `S5` (claim/lease/token fencing) and `S6` (atomic rollback with zero orphan requirements).
- **Impact on Existing DB RPCs & TypeScript Contracts:** Zero changes; exercises existing `claim_analysis_run(..., p_lease_seconds => 30)` + `renew_analysis_run_lease` + `fail_analysis_run` parameters (`30s` minimum clamp enables fast real-DB lease-expiry verification in `P4.11` without mocking Postgres clock!).
- **Implementation Complexity:** Medium.
- **Recommended Option:** **Option A (Mocked fault injection in `P4.3`–`P4.5` + live concurrent race & 30s-lease reclaim test in `P4.11`).**
- **Reason for Recommendation:** Uses the DB's existing `30s` minimum `p_lease_seconds` clamp to prove real PostgreSQL lease expiry + token fencing end-to-end while keeping `P4.3`–`P4.5` TDD feedback loops instant.
- **Timing / Gating:** **Start mocked tests incrementally in `P4.3`–`P4.5`; run full live concurrency suite in `P4.11` (no upfront `P4.1` blocker).**

---

### Decision D20 (Plan `#20`): End-to-End Authenticated Browser Journeys (`W1`–`W10`, `P4.11`)

- **Exact Question:** [`tests/e2e/app-shell.spec.ts`](../../tests/e2e/app-shell.spec.ts) tests only shell navigation. How should Playwright test the full authenticated `W1`–`W10` user journey without creating flaky Gemini failures or cluttering retained fixtures?
- **Available Alternatives:**
  1. **Option A (Isolated Auth Session Setup + Mocked/Recorded Gemini Determinism + Real Next.js + Real Supabase):** Authenticate an isolated test user via Playwright `storageState` / API sign-in (`W1`), drive UI through real `/api/*` + real Supabase `ubgompdlvsubvhatafao` (`W2`–`W10`), using a deterministic AI test stub/fixture toggle (or controlled test server mode) for predictable requirements/excerpts unless running explicit live-Gemini smoke checks. Clean up/archive only that E2E run's isolated records afterward.
  2. **Option B (Always Hit Live External Gemini During Every Playwright Run):** Slow, non-deterministic excerpts/counts can flake assertions, and consumes paid quota repeatedly.
- **Advantages & Disadvantages:** Option A makes Playwright UI tests fast, deterministic, and immune to external LLM phrasing variance while genuinely testing the entire Next.js UI -> API Route -> Service -> PostgreSQL RLS/RPC stack end-to-end!
- **Security & Data-Integrity Implications:** Any AI test stubbing must strictly be guarded behind non-production test harness flags (never bypasses Auth, RLS, `claim_analysis_run`, grounding validation, scoring, or `complete_analysis_run_persistence` — only replaces raw `GoogleGenAI` network output!).
- **Impact on Existing DB RPCs & TypeScript Contracts:** Zero DB changes. Uses `AnalyzeRequirementsDependencies.generateStructured` DI seam already cleanly designed in [`analyze-requirements.ts`](../../src/lib/ai/analyze-requirements.ts)!
- **Implementation Complexity:** Medium.
- **Recommended Option:** **Option A (Real Auth + Real Supabase `ubgompdlvsubvhatafao` + Deterministic DI/Test-Mode Gemini Fixture for `W1`–`W10` E2E, plus separate occasional live-Gemini smoke test).**
- **Reason for Recommendation:** Leverages `AnalyzeRequirementsDependencies.generateStructured` cleanly to achieve deterministic Playwright E2E reliability across all UI/API/DB layers while never modifying retained synthetic data.
- **Timing / Gating:** **Deferrable to `P4.11`**.

---

## 4. Decision Dependencies & Sequencing

```mermaid
flowchart TD
  D06["D06: ServiceContext DI (Before P4.1)"] --> P41["P4.1 Foundation"]
  D09["D09: Archive-Only Lifecycle (Before P4.2)"] --> P42["P4.2 Projects"]
  D17["D17: Retain 29 Rows & Test Isolation (Active Now)"] --> P42
  D07["D07: Projects Status/Score Guard (P4.2 / Defer Trigger)"] --> P42
  D15["D15: Bounded Sync + Heartbeats (Before P4.3/P4.4)"] --> P43["P4.3 Claim & Lease"]
  D01["D01: Hydrated Replay Payload (Before P4.3)"] --> P43
  P43 --> P44["P4.4 AI Orchestration"] --> P45["P4.5 Atomic Persistence"]
  D16["D16: Read Pagination Bounds"] --> P45
  D02["D02: Req Create/Edit/Evidence Routes"] --> P46["P4.6 Requirements"]
  D10["D10: createReq Schema Server Code"] --> P46
  D11["D11: clearNotes Field"] --> P46
  D03["D03: Clarification Mutations"] --> P47["P4.7 Clarifications"]
  D12["D12: includeUnresolvedBlockers Gate"] --> P48["P4.8 Brief"]
  D13["D13: Brief Status & Finalized Rule"] --> P48
  D05["D05: Checklist Task Mode"] --> P49["P4.9 Checklist"]
  D14["D14: importanceScore & YYYY-MM-DD"] --> P49
  D04["D04: Readiness GET vs POST + ready Sync"] --> P410["P4.10 Readiness"]
  D18["D18: Live Int Harness"] --> P411["P4.11 E2E & Security"]
  D19["D19: Concurrency/Crash Tests"] --> P411
  D20["D20: Playwright Auth E2E"] --> P411
```

---

## 5. Deferred Decisions (Safe to Finalize After `P4.1` Starts)

| Decision ID | Earliest Milestone Actually Blocked | Why Safe to Defer |
|---|---|---|
| **D07** (`projects` DB trigger `000009`) | Pre-production hardening (API allowlist active in `P4.2`) | Downstream gates validate DB requirements/evidence/checklist independently; no SQL rewrite needed during Phase 4 coding |
| **D08** (`VALIDATE CONSTRAINT` on 6 `NOT VALID` CHECKs) | Pre-production DB hygiene | All future writes are already checked by `NOT VALID` constraints |
| **D02, D10, D11** (Requirements extended mutations & schemas) | `P4.6` | Only affects requirement manual create/edit/review endpoints after `P4.1`–`P4.5` |
| **D03** (Clarification question & missing-info mutations) | `P4.7` | Scoped cleanly to clarification routes/service |
| **D12, D13** (Brief blocker gate & status) | `P4.8` | Scoped cleanly to brief service/routes |
| **D05, D14** (Checklist batch mode, derived importance, date format) | `P4.9` (batch mode even post-MVP) | Scoped cleanly to checklist service/routes |
| **D04** (Readiness `GET` vs `POST` & auto-`ready`) | `P4.10` | Scoped cleanly to readiness service/routes |
| **D16** (Large-project pagination) | `P4.5` / `P4.6` | Additive optional query params; `P4.1`–`P4.4` unaffected |
| **D18, D19, D20** (Live Vitest harness, concurrency race, E2E) | `P4.11` (incremental unit/route fault injection in `P4.3`–`P4.5`) | Test strategy decisions do not block `P4.1` runtime implementation |

---

## 6. Consolidated Risks & Trade-Offs

1. **Unverified Hosting `maxDuration` (`D15`):** If the target deployment tier configures a route `maxDuration` shorter than the bounded multi-source Gemini execution window, synchronous 10-source runs risk gateway termination regardless of Stage A concurrency. *Mitigation:* Verify the deployment tier's `maxDuration` setting (and Fluid Compute / proxy idle timeout) first, then calibrate `MAX_SYNC_ANALYSIS_SOURCES` cleanly so lower-budget environments reject oversized synchronous batches upfront with actionable guidance while higher-budget hosts execute up to 10 sources cleanly without queue overhead.
2. **Stale Client State After Material Edit (`D02`):** `update_requirement_details` triggers `approved -> pending` inside Postgres; if any client caches `'approved'` locally instead of replacing state with the server response, brief/checklist expectations diverge.
3. **Unenforced `finalized` Brief Immutability in SQL (`D13`) — Remediated in `P4.8.1`:** Initial `000005` `update_requirement_brief_section` did not block updating `'finalized'` briefs inside SQL. Migration [`20261207000010_enforce_finalized_brief_immutability.sql`](../../supabase/migrations/20261207000010_enforce_finalized_brief_immutability.sql) adds a `BEFORE UPDATE` trigger (`enforce_finalized_brief_immutability`) and hardens `update_requirement_brief_section()` to enforce finalized immutability, archived-project rejection, and canonical parent-project lock ordering directly in PostgreSQL (`[CONFLICT]`, HTTP `409`).
4. **Checklist Link Stale After Requirement Re-Review (`P4.9` / `D04`):** If an approved requirement with existing `checklist_tasks` is materially edited and reset to `'pending'`, existing tasks persist in `checklist_tasks` until re-reviewed (`D04` live readiness checks still catch the unapproved requirement as a blocker!).

---

## 7. Decisions Requiring Explicit User Approval Before Implementation

### Gate 1 — Implemented & Verified (`P4.1`–`P4.5`, Including Combined `P4.4 + P4.5`)
1. **Approve `D06` (`Implemented P4.1`):** Inject authenticated per-request `supabase: SupabaseClient<Database>` inside `ServiceContext` (from `requireAuthenticatedUser()`), keeping `createSupabaseAdminClient()` strictly forbidden in routes/services.
2. **Approve `D09` (`Implemented P4.2`):** Confirm **archive-only** project lifecycle (`GET`/`PATCH` only, `status = "archived"`), with no `DELETE /api/projects/[projectId]` endpoint or `DELETE` privilege added.
3. **Approve `D01` (`Implemented P4.5`):** Confirm `POST /api/analysis` returns full hydrated run entities (`requirements`, `missingInformation`, `clarificationQuestions`, `persisted`, `modelMetadata`) on completed idempotent replay (`meta.replayed = true`), matching fresh synchronous `200` responses without re-running Gemini.
4. **Approve `D15` + Deployment Check (`Implemented Combined P4.4 + P4.5`):** Combined `P4.4` and `P4.5` executed synchronously under `export const maxDuration = 300`, `270s` hard execution wall-clock abort, serialized non-overlapping `renew_analysis_run_lease` heartbeats, bounded transient `503`/`504` extraction resilience, and atomic `complete_analysis_run_persistence()` transaction without introducing migration `000010`.
5. **Confirm `D17` (`Active`):** Confirm policy to intentionally retain the `29` Phase 3.3.3 synthetic records untouched and isolate all Phase 4 tests via unique identifiers/accounts.

### Gate 2 — Confirm Before Executing Milestones `P4.6`–`P4.10` (Can Review Now or Incrementally)
6. **Approve `D02`, `D10`, `D11` (`P4.6`):** Action-discriminated `PATCH /api/requirements` + `POST /api/requirements`, server-owned `REQ-###` (dropping required client `code`), deterministic importance recompute on detail edits, and explicit `clearNotes`.
7. **Approve `D03` (`P4.7`):** Action-discriminated `PATCH /api/clarifications` for sending questions (`'sent'`) and dismissing/resolving missing info.
8. **Approve `D12`, `D13` (`P4.8`):** `includeUnresolvedBlockers: false` failing closed (`422`), UUID `sections[].id`, optional brief `status`, and `'finalized'` brief immutability.
9. **Approve `D05`, `D14` (`P4.9`):** Single-task creation first (confirm whether to also include deterministic batch task generation in MVP), server-derived `importance_score`, strict `YYYY-MM-DD` `dueDate`.
10. **Approve `D04` (`P4.10`):** Non-mutating `GET /api/readiness`, persistent `POST /api/readiness`, and syncing non-archived `projects.status` (`'in_review' <-> 'ready'`).
11. **Confirm Deferrals (`D07`, `D08`, `D16`, `D18`, `D19`, `D20`):** Confirm deferring optional `projects` trigger (`000009`) and `VALIDATE CONSTRAINT` to pre-production hardening, opt-in live tests in `P4.11`, and DI-stubbed E2E execution strategy.
