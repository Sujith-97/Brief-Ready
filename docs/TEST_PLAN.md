# BriefReady Test Plan & Requirement-to-Test Traceability Matrix

**Role:** QA, DevOps, Integration Coordination & Documentation  
**Branch:** `monish-raj-m/qa-devops`  
**Status:** Active (Foundation + QA/Research Deliverables)

---

## 1. Objectives & Scope

This test plan establishes automated and manual verification across BriefReady's MVP pipeline:

> Create Project -> Enter Client Instructions -> AI Analysis -> Inspect Evidence & Confirmed/Unclear/Missing -> Developer Review/Approval -> Clarification Q&A & Developer Review -> Editable Brief (`To be confirmed`) -> Requirement-Linked Checklist -> Explainable Project Readiness.

### Out-of-Scope (Explicitly Excluded from MVP)
- Second-model verification
- Change detection & change-impact analysis
- Requirement version history
- Advanced dependency tracking

---

## 2. Core Product Rules Under Test

| Rule ID | Core Product Rule | Primary Code/Schema Enforcement |
| :--- | :--- | :--- |
| **CR-1** | AI classification (`confirmed` / `unclear`) and developer approval (`pending` / `approved` / `rejected` / `needs_revision`) are separate (`AI Confirmed != Developer Approved`). | `src/types/enums.ts`, `src/services/requirement.service.ts` (`mapAiRequirementToDraft`), `src/lib/domain-guards.ts`, `supabase/migrations/20261205000001_initial_schema.sql` |
| **CR-2** | `Confirmed` and `Unclear` requirements must have real source evidence; `Missing` decisions must NOT have fabricated evidence. | `src/lib/validation/ai-analysis.ts` (`aiConfirmedRequirementSchema`, `aiMissingDecisionSchema`), `src/lib/gemini/evaluation.ts` (`validateAiOutputConsistency`) |
| **CR-3** | Only developer-approved requirements (`approvalStatus === "approved"`) can enter approved scope or become checklist tasks. | `src/lib/domain-guards.ts` (`canCreateChecklistTaskFromRequirement`), `src/services/checklist.service.ts` (`assertChecklistRequirementEligible`), SQL trigger `trg_checklist_tasks_require_approved` |
| **CR-4** | Client clarification responses enter `pending_review` and require explicit developer review before changing scope. | `src/lib/domain-guards.ts` (`requiresDeveloperClarificationReview`), `src/lib/validation/clarification.ts`, `clarification_responses.review_status` |
| **CR-5** | Missing decisions belong under **To be confirmed** (`missing_information` / `unresolved_missing_info_ids`), never fabricated as confirmed requirements. | `src/types/domain.ts` (`MissingInformation`, `RequirementBrief.unresolvedMissingInfoIds`), `src/lib/gemini/evaluation.ts` |
| **CR-6** | Project readiness must return deterministic, explainable reasons (`blocker`, `warning`, `pass`), not an arbitrary unexplained score. | `src/lib/scoring/readiness.ts` (`evaluateStarterReadiness`), `src/lib/validation/readiness.ts` |

---

## 3. Cross-Team Contract Notes (Audit Findings)

1. **Importance Scale Alignment (`0–10` in Foundation vs `0–100` in PRD):**
   - The current `main` foundation (`src/lib/scoring/importance.ts`, `src/lib/validation/common.ts`, `src/lib/validation/requirement.ts`, `supabase/migrations/20261205000001_initial_schema.sql`, `src/components/requirements/RequirementCard.tsx`, and starter `tests/unit/importance.test.ts`) implements a **`0–10`** factor and weighted score scale (`IMPORTANCE_FACTOR_MAX = 10`; bands `critical >= 8`, `high >= 6`, `medium >= 3.5`, `low < 3.5`; inputs `9/8/10/7` -> `8.8`).
   - The Member PRD specifies a **`0–100`** scale (`90/80/100/70` -> `88`; bands `Critical 80–100`, `High 60–79`, `Medium 40–59`, `Low 0–39`).
   - **QA Policy:** Unit tests import and verify `@/lib/scoring/importance` directly without duplicating business logic, confirming the active `0–10` math (`9/8/10/7` -> `8.8`, exact weights `40%/25%/25%/10%`) and boundary rejection (`> 10` / `< 0`). Scaling to `0–100` requires a coordinated schema + migration + UI PR across Backend and Frontend owners.
2. **`aiUnclearRequirementSchema` Evidence Gap:**
   - `aiConfirmedRequirementSchema` enforces `.min(1)` evidence via Zod, whereas `aiUnclearRequirementSchema` in `src/lib/validation/ai-analysis.ts` currently allows `evidence: []`. Deterministic consistency validation in `src/lib/gemini/evaluation.ts` flags `Unclear` items lacking source evidence so CR-2 is still enforced during QA evaluation and backend validation.
3. **Checklist Status Enum Mapping:**
   - The canonical backend/UI enum in `src/types/enums.ts` and SQL `check` constraint is `todo | in_progress | blocked | done`, mapping to user-facing lifecycle concepts (`todo` = Not Started, `in_progress` = In Progress, `done` = Completed, `blocked` = Blocked).
4. **Starter Stub State:**
   - Service implementations in `src/services/*.ts` currently throw `NotImplementedServiceError` (`501 NOT_IMPLEMENTED`). Integration tests verify both the live `501` starter stubs and full end-to-end route handler behavior with mocked services.

---

## 4. Test Environments

| Environment | Purpose | External Secrets Required | Automated Commands |
| :--- | :--- | :--- | :--- |
| **Offline / CI (`ubuntu-latest`)** | Typecheck, lint, Vitest unit + mocked API integration tests, offline AI quality evaluation harness, production build, standalone Playwright shell/form E2E tests | None (`NEXT_PUBLIC_APP_URL` optional) | `npm run typecheck`, `npm run lint`, `npm test`, `npm run eval:ai`, `npm run build`, `npm run test:e2e` |
| **Live Integration / Staging** | Real Supabase Auth + Cloud PostgreSQL RLS verification, live Gemini structured extraction evaluation, full live Playwright E2E journey | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `GEMINI_API_KEY`, `PLAYWRIGHT_LIVE_E2E=true` | `npm run eval:ai -- --live`, `PLAYWRIGHT_LIVE_E2E=true npm run test:e2e` |

---

## 5. Requirement-to-Test Traceability Matrix

| Feature / Rule | Unit Tests (Vitest) | API / Integration Tests (Vitest) | Playwright E2E Tests | Security / RLS Tests | Manual Acceptance Check |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **CR-1: AI Confirmed != Developer Approved** | `tests/unit/contracts.test.ts`, `tests/unit/domain-rules.test.ts` (`mapAiRequirementToDraft` sets `approvalStatus: "pending"`) | `tests/integration/api-routes.test.ts`, `tests/integration/mvp-workflow.test.ts` (`PATCH /api/requirements`) | `tests/e2e/live-mvp-journey.spec.ts` (inspect AI Confirmed vs Pending Developer Review badge) | `tests/unit/security.test.ts` (service-layer approval guard) | Confirm UI displays distinct "AI Confirmed" and "Pending Developer Review" badges |
| **CR-2: Source Evidence Grounding & No Fabricated Evidence** | `tests/unit/ai-validation.test.ts`, `tests/unit/contracts.test.ts` (`validateAiOutputConsistency`, Zod evidence checks) | `tests/integration/mvp-workflow.test.ts` (`POST /api/analysis` validation) | `tests/e2e/live-mvp-journey.spec.ts` (expand `Source Evidence` block) | `tests/unit/security.test.ts` (no prompt/key leak in error envelopes) | Inspect synthetic scenario evaluation report (`npm run eval:ai`) |
| **CR-3: Checklist Task Approval Gate** | `tests/unit/contracts.test.ts`, `tests/unit/domain-rules.test.ts` (`canCreateChecklistTaskFromRequirement`, `assertChecklistRequirementEligible`) | `tests/integration/mvp-workflow.test.ts` (`POST /api/tasks` returns `422 UNPROCESSABLE_ENTITY` on unapproved requirement) | `tests/e2e/live-mvp-journey.spec.ts` (create task only from approved req; update status) | `tests/unit/security.test.ts` (verifies `trg_checklist_tasks_require_approved` trigger in SQL migration) | Attempt creating task from unapproved requirement in live Supabase/API and verify rejection |
| **CR-4: Clarification Review Gate** | `tests/unit/contracts.test.ts`, `tests/unit/domain-rules.test.ts` (`requiresDeveloperClarificationReview`) | `tests/integration/mvp-workflow.test.ts` (`POST /api/clarifications` submit_response -> `PATCH /api/clarifications` review) | `tests/e2e/live-mvp-journey.spec.ts` (submit client response -> verify pending_review -> developer accept) | `tests/unit/security.test.ts` (verifies `clarification_responses` RLS policies) | Verify submitting response does not auto-approve linked requirement |
| **CR-5: Missing Decisions under To Be Confirmed** | `tests/unit/ai-validation.test.ts`, `tests/unit/domain-rules.test.ts` | `tests/integration/mvp-workflow.test.ts` (`GET /api/requirements`, `POST/PATCH /api/brief`) | `tests/e2e/live-mvp-journey.spec.ts` (Missing section + Brief `open_questions` / `To be confirmed`) | `tests/unit/security.test.ts` (verifies `missing_information` & `requirement_briefs` RLS) | Confirm unresolved gaps render in Missing / To be confirmed, not Confirmed Scope |
| **CR-6: Explainable Readiness & Reasons** | `tests/unit/contracts.test.ts`, `tests/unit/domain-rules.test.ts` (`evaluateStarterReadiness`) | `tests/integration/mvp-workflow.test.ts` (`GET`/`POST /api/readiness`) | `tests/e2e/app-shell.spec.ts`, `tests/e2e/live-mvp-journey.spec.ts` | `tests/unit/security.test.ts` (owner-scoped readiness read) | Verify every readiness state lists structured `blocker` / `warning` / `pass` reasons |
| **Importance Scoring Formula & Bands** | `tests/unit/importance.test.ts` (40/25/25/10 weights, bounds, bands, `9/8/10/7 -> 8.8`) | `tests/integration/mvp-workflow.test.ts` (weighted score persisted by server, not client/AI) | `tests/e2e/live-mvp-journey.spec.ts` | N/A | Verify card displays calculated score & 4 factor breakdown |
| **Synthetic Scenario Coverage (5 Types)** | `tests/unit/ai-validation.test.ts` (explicit, ambiguous/missing, negation/exclusion, conditional, contradiction) | `scripts/run-ai-eval.mjs` (`npm run eval:ai`) | `tests/e2e/starter-workflow.spec.ts` (synthetic input submission) | N/A | Review `eval:ai` metrics across all 5 synthetic scenarios |
| **Auth, Ownership & RLS Isolation** | `tests/unit/security.test.ts` (`requireAuthenticatedUser`, `assertResourceOwnership`, SQL RLS parser checks) | `tests/integration/api-routes.test.ts`, `tests/integration/mvp-workflow.test.ts` (`401`, `403`, `400`, `404`, `503`) | `tests/e2e/app-shell.spec.ts`, `tests/e2e/starter-workflow.spec.ts` (`/login`, `/signup`), `tests/e2e/live-mvp-journey.spec.ts` | `tests/unit/security.test.ts`, `docs/SECURITY_QA_REPORT.md` | Cross-user integration check with two separate Supabase Auth test users |
| **Project CRUD & Workspace Shell** | `tests/unit/contracts.test.ts` (`createProjectInputSchema`, `updateProjectInputSchema`) | `tests/integration/api-routes.test.ts`, `tests/integration/mvp-workflow.test.ts` (`GET/POST /api/projects`, `GET/PATCH /api/projects/[projectId]`) | `tests/e2e/app-shell.spec.ts`, `tests/e2e/starter-workflow.spec.ts` | `tests/unit/security.test.ts` (`projects` RLS policies) | Responsive desktop & mobile viewport navigation check |

---

## 6. Entry & Exit Criteria

- **Entry Criteria:** Clean `npm ci`, valid `tsconfig.json` strict build, zero untracked `.env*` secrets.
- **Exit Criteria (QA Sign-Off):**
  - `npm run typecheck` passes with 0 errors.
  - `npm run lint` passes with 0 errors.
  - `npm test` (unit + integration) passes 100% in CI (`ubuntu-latest`) and all unit/integration assertions are verified.
  - `npm run eval:ai` passes all 5 synthetic scenario checks with 100% schema-valid rate on valid synthetic outputs and 100% rejection of malformed/fabricated outputs.
  - `npm run build` succeeds cleanly.
  - `npm run test:e2e` standalone tests pass; live E2E tests pass once Supabase/Gemini + UI wiring are integrated.
  - `docs/SECURITY_QA_REPORT.md` findings reviewed with zero unmitigated Critical/High secret or cross-tenant exposures.
