# BriefReady — Deployment Handover Guide

**Prepared for:** Team Leader / Release Owner  
**Working Branch:** `nithish/frontend-ui` (do not push/merge without review)  
**Target Production Branch:** `main`  
**Deployment Status:** Prepared for handover; **not deployed** (`npm run build` and live hosting deployment remain to be executed by the team leader in CI/hosting).

---

## 1. Application Architecture Overview

BriefReady is a full-stack Next.js 15 App Router application backed by Supabase Cloud (PostgreSQL + Auth + RLS) and Google Gemini (`@google/genai`).

- **Frontend & SSR (`src/app/`)**:
  - Public auth routes under `src/app/(auth)/`: `/login`, `/signup`
  - Authenticated workspace shell under `src/app/(workspace)/`: `/dashboard`, `/projects`, `/projects/new`, `/projects/[projectId]`, `/clarifications`, `/settings`
  - Global error handling: `src/app/error.tsx`, `src/app/(workspace)/error.tsx`, `src/app/not-found.tsx`
- **Session & Security Boundary (`src/middleware.ts`, `src/lib/auth/session.ts`)**:
  - Root middleware calls `updateSupabaseSession()` (`src/lib/supabase/middleware.ts`) to refresh Supabase Auth SSR cookies on every non-static request.
  - Server loaders enforce authentication via `requireAuthenticatedUser()` and verify resource ownership via `assertResourceOwnership()` (`user_id` scoping alongside Supabase RLS).
- **API Route Handlers (`src/app/api/*`)**:
  - `/api/projects`, `/api/projects/[projectId]`, `/api/analysis`, `/api/requirements`, `/api/clarifications`, `/api/brief`, `/api/tasks`, `/api/readiness`
  - Wrapped by standardized response helpers (`src/lib/api/handler.ts`, `src/lib/api/response.ts`) and Zod schemas (`src/lib/validation/*`).
- **Service & AI Layer (`src/services/*`, `src/prompts/*`, `src/lib/gemini/*`)**:
  - Domain services encapsulate Supabase queries and Gemini 2.5 Flash prompts.
  - **Important Handover Note:** All 9 services in `src/services/` are currently starter stubs returning `501 NOT_IMPLEMENTED` (`NotImplementedServiceError`) and must be completed before full interactive mutations/AI generation are live in production.
- **Database (`supabase/migrations/*`)**:
  - 9 PostgreSQL tables protected by Row Level Security (RLS), triggers, and composite indexes.

---

## 2. Hosting Recommendations

No hosting provider or pipeline is currently connected to this repository.

- **Recommended Platform — Vercel (Primary Recommendation)**:
  - Native support for Next.js 15 App Router, middleware, SSR cookie sessions, server routes, and preview deployments per GitHub branch/PR.
  - Automatic HTTPS termination and simple environment variable scoping (Preview vs. Production).
- **Alternative Node.js Hosting**:
  - Any container/Node.js 22 host capable of running `npm run build` followed by `npm run start` behind HTTPS (for example, Render, Railway, Fly.io, or AWS/GCP managed containers).
- **Database & Auth Hosting**:
  - **Supabase Cloud** (required; no local Docker Supabase setup exists in this repo).

---

## 3. Build and Start Commands

| Step | Command | Notes |
| --- | --- | --- |
| Install dependencies | `npm ci` | Requires Node.js 22 LTS (per `.github/workflows/ci.yml`) |
| Type checking | `npm run typecheck` | Runs `tsc --noEmit` |
| Linting | `npm run lint` | Runs `eslint .` |
| Unit & integration tests | `npm run test` | Runs `vitest run` (`tests/unit`, `tests/integration`) |
| Combined static + test check | `npm run verify` | Runs `typecheck && lint && test` |
| Production build | `npm run build` | Runs `next build` (outputs to `.next` or `NEXT_DIST_DIR`) |
| Production start | `npm run start` | Runs `next start` |
| E2E tests (after build) | `npm run test:e2e` | Runs Playwright (`playwright test`, binds port `3100`) |

> **Security Headers Included in Build (`next.config.ts`):**
> `reactStrictMode: true`, `poweredByHeader: false`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `X-DNS-Prefetch-Control: off`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`.

---

## 4. Required Environment Variables

Configure these in the hosting provider's environment settings. **Never commit secrets or `.env.local` to Git.** Reference template: [.env.example](.env.example).

| Variable Name | Visibility | Required | Purpose & Configuration Notes |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_APP_URL` | Public (Client + Server) | Yes | Full canonical origin URL, e.g., `https://briefready.yourdomain.com` (no trailing slash). Used for links/redirect references. |
| `NEXT_PUBLIC_SUPABASE_URL` | Public (Client + Server) | Yes | Supabase Cloud project URL (`https://<project-ref>.supabase.co`). |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public (Client + Server) | Yes | Supabase project anonymous / publishable key (`anon` key). Safe for browser when RLS is enforced. |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server-Only Secret** | Required for privileged server tasks | Supabase `service_role` key. **Bypasses RLS—never prefix with `NEXT_PUBLIC_`** and never log or return in client payloads. Loaded strictly via `src/lib/env.server.ts` (`import "server-only"`). |
| `GEMINI_API_KEY` | **Server-Only Secret** | Required for AI analysis | Google Gemini API key from Google AI Studio / Cloud. Used strictly server-side in `src/lib/gemini/client.ts`. |
| `GEMINI_MODEL` | **Server-Only** | Optional | Model identifier; defaults to `gemini-2.5-flash` in `src/lib/env.server.ts`. |

---

## 5. Supabase Configuration Requirements

1. **Create a Supabase Cloud Project** in the target region.
2. **Apply Database Migrations in Order**:
   - Migration 1: [supabase/migrations/20261205000001_initial_schema.sql](supabase/migrations/20261205000001_initial_schema.sql)
     - Creates enums, 9 tables (`profiles`, `projects`, `ai_analyses`, `requirements`, `missing_information`, `clarification_questions`, `project_briefs`, `development_tasks`, `readiness_evaluations`), `handle_new_user()` auth signup trigger, `updated_at` triggers, and RLS policies scoping records to `auth.uid()`.
   - Migration 2: [supabase/migrations/20261207000001_indexes_and_brief_version_constraint.sql](supabase/migrations/20261207000001_indexes_and_brief_version_constraint.sql)
     - Adds composite query indexes and unique `(project_id, version)` index on `project_briefs`.
3. **Verify Row Level Security (RLS)**:
   - Confirm RLS is **Enabled** on all 9 application tables after running Migration 1.
4. **Verify Auth Settings**:
   - Enable **Email** provider under **Authentication -> Providers**.
   - Decide whether email confirmation should be enabled for production users and verify SMTP settings if confirmation emails are turned on.

---

## 6. Authentication Redirect URLs

In **Supabase Dashboard -> Authentication -> URL Configuration**, configure:

- **Site URL**:
  - Production: `https://<your-production-domain>`
  - Local dev (separate dev Supabase project recommended): `http://localhost:3000`
- **Additional Redirect URLs**:
  - `https://<your-production-domain>/**`
  - `https://<your-production-domain>/login`
  - `https://<your-production-domain>/signup`
  - `https://<your-production-domain>/dashboard`
  - If using preview deployments (e.g., Vercel preview URLs), add the preview wildcard pattern approved by your team policy, plus `http://localhost:3000/**` for development environments.

Ensure `NEXT_PUBLIC_APP_URL` in the hosting environment matches the exact **Site URL** protocol and hostname (HTTPS in production).

---

## 7. GitHub Branch & CI Information

- **Active Development Branch**: `nithish/frontend-ui`
  - Includes committed work through Phase 9 (latest commits: `5c5db26`, `40751fe`, `f5f652b`), plus Phase 10 documentation updates (`.env.example`, `README.md`, `DEPLOYMENT_HANDOVER.md`) currently uncommitted in the local working tree.
- **Protected / Target Branch**: `main`
  - Do **not** push directly to `main` or merge prematurely without team leader review.
- **CI Workflow**: [.github/workflows/ci.yml](.github/workflows/ci.yml)
  - Triggers on `push` and `pull_request` to `main`.
  - Runs on `ubuntu-latest` with Node.js `22`: `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` (`NEXT_PUBLIC_APP_URL: http://localhost:3000`).
- **Recommended Merge Flow**:
  1. Team leader reviews Phase 10 changes and branch commits on `nithish/frontend-ui`.
  2. Commit and push `nithish/frontend-ui` to GitHub.
  3. Open Pull Request `nithish/frontend-ui` -> `main` and confirm all `.github/workflows/ci.yml` checks (including `npm run build`) pass cleanly on Linux CI.

---

## 8. Deployment Prerequisites

Before deploying BriefReady to a production user-facing environment, complete all of the following:

1. **Decide Release Scope Regarding Backend Services**:
   - Either implement the 9 service classes in `src/services/` (Supabase CRUD + Gemini AI analysis) prior to launch, **or** explicitly deploy as a UI/architecture preview while API mutation routes still return `501 NOT_IMPLEMENTED`.
2. **Run Clean Production Build & E2E Verification**:
   - Run `npm run build` and `npm run test:e2e` on a clean Linux CI runner or non-sandboxed workstation.
3. **Provision Supabase Cloud & Apply Both Migrations**:
   - Confirm both SQL migration files ran with zero errors and all RLS policies are active.
4. **Set All Required Environment Variables** in the hosting platform for Preview and Production environments.
5. **Run `npm audit` on a Networked Machine**:
   - Review dependency advisories before production launch (offline sandbox prevented running `npm audit`).

---

## 9. Post-Deployment Testing Checklist

After the team leader deploys to staging/production, verify the following:

- [ ] **TLS & Security Headers**: Visit `https://<domain>` and verify `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and `Referrer-Policy` are present; `X-Powered-By` is absent.
- [ ] **Public & Error Routes**: Verify `/`, `/login`, `/signup`, and an unknown route (`/non-existent-route` -> custom 404 page) render without 500 errors.
- [ ] **Unauthenticated Guard**: Confirm visiting `/dashboard`, `/projects`, `/clarifications`, and `/settings` while logged out redirects cleanly or blocks unauthorized data access.
- [ ] **Sign Up & Sign In**: Register a test account via `/signup`, verify `profiles` row is created by trigger, sign in via `/login`, and confirm redirect/access to `/dashboard`.
- [ ] **Session Persistence**: Refresh `/dashboard` and `/projects` and confirm Supabase SSR cookies keep the session active.
- [ ] **Project Creation & Workspace Tabs** *(once services in `src/services/` are implemented)*:
  - Create a project at `/projects/new` -> verify persistence in Supabase `projects`.
  - Run AI requirement extraction/classification/missing-info analysis -> verify `requirements`, `missing_information`, and `clarification_questions`.
  - Approve/flag requirements, record clarification answers, generate a versioned Project Brief (`project_briefs`), toggle checklist tasks (`development_tasks`), and confirm Readiness Score updates.
- [ ] **Cross-User Isolation (RLS Check)**: Sign in as a second user and confirm User A's projects cannot be accessed via `/projects/<user-a-id>` or `/api/projects/<user-a-id>`.

---

## 10. Potential Deployment Risks

| Risk | Impact | Mitigation |
| --- | --- | --- |
| **Stubbed Services (`501 NOT_IMPLEMENTED`)** | API mutations and AI generation fail with HTTP 501 in production | Implement `src/services/*` before enabling production client traffic, or clearly restrict deployment to staging/preview. |
| **Missing or Mismatched Env Vars** | Auth failure, broken redirects, or disabled AI endpoints | Double-check all 6 variables in hosting settings against `.env.example` and verify `NEXT_PUBLIC_APP_URL` matches HTTPS origin. |
| **Skipped Second Migration** | Duplicate brief versions or slower project/requirement queries | Run both `20261205000001_initial_schema.sql` and `20261207000001_indexes_and_brief_version_constraint.sql` in exact order. |
| **Auth Redirect Mismatch** | Email confirmation or OAuth/auth links redirect to `localhost:3000` or fail | Set Supabase Site URL and Redirect URLs to the deployed HTTPS domain before testing signup/login. |
| **Leaked Service Role Key** | Full RLS bypass if accidentally exposed | Keep `SUPABASE_SERVICE_ROLE_KEY` server-only (already protected via `src/lib/env.server.ts` + `server-only`); never add `NEXT_PUBLIC_`. |
| **Windows / OneDrive File Locking on Build** | `next build` can stall locally inside synced OneDrive folders | Run production builds inside GitHub Actions CI (`ubuntu-latest`) or a non-OneDrive local path. |

---

## 11. Remaining Tasks for the Team Leader

1. Review Phase 10 documentation changes (`.env.example`, `README.md`, `DEPLOYMENT_HANDOVER.md`) and commit history on branch `nithish/frontend-ui`.
2. Commit and push `nithish/frontend-ui` and open a Pull Request targeting `main`.
3. Verify `.github/workflows/ci.yml` passes (`typecheck`, `lint`, `test`, and `build`) and run `npm audit` on a networked machine.
4. Coordinate completion/merge of backend Supabase & Gemini service implementations in `src/services/` (backend + AI team streams).
5. Provision production Supabase Cloud project, apply both SQL migrations, and configure Auth Site URL & Redirect URLs.
6. Connect repository to the chosen hosting platform (recommended: Vercel), configure environment variables, deploy, and execute Section 9's post-deployment verification checklist.
