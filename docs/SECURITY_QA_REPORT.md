# BriefReady Security & Privacy QA Report

**Branch:** `monish-raj-m/qa-devops`  
**Audit Date:** 2026-12-06  
**Scope:** Row Level Security (RLS), authentication & session derivation, server-only secrets & client bundle isolation, environment hygiene, error handling, and upload/storage posture.

---

## 1. Executive Summary

BriefReady's foundation establishes strong database-level RLS boundaries, server-only secret isolation (`"server-only"`), safe API error envelopes, and placeholder-safe environment parsing. However, because **backend services (`src/services/*.ts`) are currently starter stubs returning `501 NOT_IMPLEMENTED`**, live cross-user Supabase RLS execution and production deployment checks cannot be completed until Backend & Integration merges service implementations. Several pre-integration hardening items are recorded below so they are addressed before production launch.

---

## 2. Verified Security Controls (Automated & Code-Audited)

| Control Area | Verification Method | Status | Evidence / Reference |
| :--- | :--- | :--- | :--- |
| **Database RLS on All 9 Tables** | SQL DDL audit + `tests/unit/security.test.ts` | **PASS (DDL)** / Pending live Supabase test | `supabase/migrations/20261205000001_initial_schema.sql` enables RLS on `projects`, `requirements`, `requirement_evidence`, `missing_information`, `clarification_questions`, `clarification_responses`, `requirement_briefs`, `checklist_tasks`, and `readiness_assessments` with `auth.uid() = owner_id` policies for `select`, `insert`, `update`, `delete` plus parent-project ownership `with check` subqueries. |
| **PostgreSQL Trigger Integrity** | SQL DDL audit + `tests/unit/security.test.ts` | **PASS (DDL)** | `set_updated_at()` and `enforce_checklist_requirement_approved()` both declare `set search_path = ''`. `trg_checklist_tasks_require_approved` prevents inserting/updating tasks linked to non-approved requirements. |
| **Server-Side Session Derivation** | Code audit of `src/app/api/*` + `tests/integration/mvp-workflow.test.ts` | **PASS** | All 8 API routes call `requireAuthenticatedUser()` (`src/lib/auth/session.ts`) backed by `supabase.auth.getUser()`, passing `auth.user.id` to services rather than trusting browser-supplied user IDs. |
| **Fail-Closed Auth When Unconfigured** | `src/lib/auth/session.ts` + `tests/integration/mvp-workflow.test.ts` | **PASS** | Returns `503 CONFIGURATION_ERROR` when Supabase Cloud env vars are absent/placeholder and `401 UNAUTHORIZED` when session is missing/invalid. |
| **Server Secrets Excluded from Client Bundle** | Static scan (`tests/unit/security.test.ts`) + `next build` inspection | **PASS** | `src/lib/env.server.ts`, `src/lib/gemini/client.ts`, and `src/lib/supabase/server.ts` import `"server-only"`. No `"use client"` file imports `GEMINI_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, or `createSupabaseAdminClient`. `src/app/(workspace)/settings/page.tsx` renders boolean configuration status only (never values). |
| **Git & `.env.example` Hygiene** | `.gitignore` + `.env.example` inspection (`tests/unit/security.test.ts`) | **PASS** | `.gitignore` excludes `.env`, `.env.*`, `!.env.example`, `*.pem`. `.env.example` contains placeholders only (`your-*`), which `getPublicEnv()` and `getServerEnv()` explicitly reject. |
| **Safe Error Envelopes** | `src/lib/api/handler.ts` + `tests/unit/security.test.ts` | **PASS** | Unhandled exceptions return `500 INTERNAL_ERROR` with generic message `"An unexpected server error occurred."` and omit stack traces or sensitive strings from the JSON payload. |
| **File Upload / Storage Rules** | Codebase & migration scan | **N/A (Not in Current MVP Build)** | No Supabase Storage bucket or file upload API route exists in `main` yet. If added later, must use a private bucket, MIME/size limits, owner-scoped RLS policies, and signed URLs. |

---

## 3. Identified Gaps & Pre-Integration Recommendations (Honest Findings)

1. **`501` Service Stubs Prevent Live Cross-User RLS Verification (Severity: High — WIP):**
   - `SupabaseProjectService`, `SupabaseRequirementService`, `SupabaseClarificationService`, `SupabaseBriefService`, `SupabaseChecklistService`, `SupabaseReadinessService`, and `GeminiExtractionService` currently throw `NotImplementedServiceError`.
   - **Action Required:** Once Backend implements Supabase queries, execute two-user cross-tenant isolation tests (User A vs User B) against a dedicated Supabase Cloud test project.
2. **`POST /api/analysis` Lacks Pre-Extraction Project Ownership Check (Severity: High — Pre-Integration):**
   - In `src/app/api/analysis/route.ts`, `requirementExtractionService.extract({ projectId, ... })` is invoked without first verifying that `auth.user.id` owns `projectId` (because `projectService.getProjectById` is still a stub).
   - **Action Required:** Before enabling Gemini calls in `/api/analysis`, look up the project via `projectService.getProjectById` and return `404`/`403` if missing or owned by another user, preventing unauthorized users from burning Gemini quota against another user's project UUID.
3. **Validation Runs Before Authentication on API Routes (Severity: Low):**
   - Route handlers (`projects`, `analysis`, `requirements`, `clarifications`, `brief`, `tasks`, `readiness`) run `parseAndValidateBody` / `parseRequiredProjectIdQuery` before `requireAuthenticatedUser()`. An unauthenticated caller sending malformed input receives `400 VALIDATION_ERROR` instead of `401 UNAUTHORIZED`.
   - **Recommendation:** Call `requireAuthenticatedUser()` first in every handler so unauthenticated callers always fail with `401`/`503` before request parsing.
4. **`clarification_responses` Initial `review_status` Enforcement via Direct Supabase PostgREST (Severity: Medium):**
   - `clarification_responses` RLS allows `insert` with `auth.uid() = owner_id`, and `review_status` defaults to `'pending_review'`, but there is no RLS `with check (review_status = 'pending_review')` or trigger preventing a client using the public anon key directly from inserting `review_status = 'approved'` without developer review.
   - **Recommendation:** Add `and review_status = 'pending_review'` to the INSERT RLS policy on `clarification_responses` (or an insert trigger) in a follow-up migration.
5. **Workspace UI Routes Do Not Redirect Unauthenticated Users in Middleware (Severity: Low — Starter Shell):**
   - `src/middleware.ts` refreshes Supabase auth cookies via `updateSupabaseSession`, but `/dashboard`, `/projects`, `/clarifications`, and `/settings` remain accessible in the starter shell without redirecting to `/login` (by design while Supabase env is optional in starter tests).
   - **Action Required:** Add route protection / redirect behavior once live Supabase Auth integration is finalized, while keeping `/login`, `/signup`, and health/starter checks accessible when needed.
6. **`aiUnclearRequirementSchema` Evidence Minimum (Severity: Low):**
   - `aiUnclearRequirementSchema` in `src/lib/validation/ai-analysis.ts` does not enforce `.min(1)` on `evidence` (unlike `aiConfirmedRequirementSchema`). Our deterministic validator in `src/lib/gemini/evaluation.ts` flags missing evidence on `unclear` items (`MISSING_EVIDENCE_ON_UNCLEAR`), and backend persistence should reject ungrounded items.
