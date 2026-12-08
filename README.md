# BriefReady

BriefReady is a developer-controlled AI requirement analysis, clarification tracking, project brief authoring, checklist task management, and explainable readiness verification MVP built with Next.js App Router, TypeScript, Tailwind CSS, Supabase Cloud (PostgreSQL 17 + RLS + PL/pgSQL RPCs), and Google Gemini.

## Implemented End-to-End MVP Workflow (`W1`–`W10`)

1. **Authentication (`W1`):** Supabase Auth cookie/SSR sessions (`/login`, `/signup`) with sign-out controls and owner-scoped `auth.uid()` enforcement on all routes.
2. **Workspaces & Immutable Multi-Source Ingestion (`W2`):** Create, list, edit, and archive projects (`/dashboard`, `/projects`, `/projects/new`, `/projects/[projectId]`); attach multiple `transcript | document | email | note` sources via `create_project_source` (deduplicated, `10`-source / `180,000`-char caps, immutable once analyzed).
3. **Controlled AI Extraction & Classification (`W3`–`W4`):** Server-side `POST /api/analysis` with `Idempotency-Key` claim/lease/fencing (`claim_analysis_run`, `renew_analysis_run_lease`, `fail_analysis_run`), Gemini structured extraction/classification/missing-decision analysis, deterministic verbatim evidence grounding (`normalizeGroundingText`), deterministic TypeScript importance scoring (`src/lib/scoring/importance.ts`), and single-transaction persistence (`complete_analysis_run_persistence`).
4. **Developer Requirement Review & Scope Control (`W4`):** Inspect evidence citations (`GET /api/requirements`), approve/reject/request revision (`review_requirement_approval`), and materially edit requirement content (`update_requirement_details`, resetting `approved -> pending`). **AI Confirmed never bypasses Developer Approved.**
5. **Clarification Workflow (`W5`):** Manage AI-identified `MissingInformation` gaps (`open | clarification_requested | resolved | dismissed`), draft/edit/send clarification questions, record client replies manually into `pending_review`, and accept/follow-up/reject replies (`review_clarification_response_atomic`) with explicit developer-selected requirement evidence linking.
6. **Editable & Finalizable Project Briefs (`W6`):** Deterministically assemble versioned project briefs from approved requirements, accepted clarifications, and unresolved decisions (`POST /api/brief`, zero Gemini rewrite), edit sections (`PATCH /api/brief`), protect existing versions with explicit regeneration confirmation, and finalize immutable versions (`enforce_finalized_brief_immutability` DB trigger + RPC guard).
7. **Requirement-Linked Checklist (`W7`):** Deterministically generate one task per approved requirement (`generate_checklist_tasks_from_approved`), create manual tasks strictly anchored to approved requirements (`enforce_checklist_requirement_approved` trigger), track status (`todo | in_progress | blocked | done`), and surface stale-origin warnings if an originating requirement leaves `approved`.
8. **Explainable Readiness & Lifecycle Governance (`W8`–`W9`):** Evaluate 5 deterministic dimensions (`requirementApproval`, `missingInformation`, `clarificationReview`, `checklistCoverage`, `projectBrief`) on `GET /api/readiness`, persist snapshots via `POST /api/readiness` (`record_readiness_assessment`), block unready promotions (`422`), support explicit `ready <-> in_review` transitions and auto-demotion on scope regression, and lock archived projects (`409`).
9. **Failure Recovery & Zero-Secret Posture (`W10`):** Sanitized API error envelopes (`400`/`401`/`404`/`409`/`413`/`422`/`502`/`503`/`504`), cross-tenant `404` masking, client-bundle secret isolation (`/settings`), and zero runtime `service_role` access to `public.*`.

### Core Architecture & Scoring Principles

- **AI Confirmed != Developer Approved:** Gemini classification (`confirmed` / `unclear`) never substitutes for human developer approval (`pending` / `approved` / `rejected` / `needs_revision`).
- **Missing Information != Requirement:** Unresolved gaps and missing decisions remain modeled separately (`MissingInformation`).
- **Checklist Approval Gate:** Only developer-approved requirements can generate or anchor `checklist_tasks`.
- **Application-Layer Importance Scoring:** `(scopeImpact × 0.40) + (timeCostImpact × 0.25) + (dependencyImpact × 0.25) + (urgency × 0.10)` is computed deterministically in [`src/lib/scoring/importance.ts`](src/lib/scoring/importance.ts).

## Environment Setup

Copy [`.env.example`](.env.example) to `.env.local` and configure required variables (never commit `.env*` secrets):

```bash
cp .env.example .env.local
```

Required keys in [`.env.example`](.env.example):
- `NEXT_PUBLIC_SUPABASE_URL` — Supabase project URL
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` — Supabase publishable anon key
- `SUPABASE_SERVICE_ROLE_KEY` — Server-only admin key (not used for `public.*` data access; retained for Supabase Auth administration / E2E test provisioning)
- `GEMINI_API_KEY` — Server-only Google Gemini API key
- `GEMINI_MODEL` — Optional model override (defaults to `gemini-2.5-flash` in [`src/lib/env.server.ts`](src/lib/env.server.ts))

## Local Development, Tests & CI Verification

```bash
npm install          # installs dependencies from package-lock.json
npm run dev          # runs local Next.js dev server
npm run typecheck    # TypeScript strict check (tsc --noEmit)
npm run lint         # ESLint check across repository
npm run test         # Vitest unit & mocked API/service integration suites
npm run verify       # runs typecheck + lint + test
npm run build        # production Next.js build
npx playwright test  # Playwright E2E specs (starts built app on port 3100)
```

> CI (`.github/workflows/ci.yml`) runs on Node 22 with `npm ci`, `npm run typecheck`, `npm run lint`, `npm run test`, and `npm run build`.

## Deployment Readiness Notes

1. **Database Migrations:** All `13` SQL migrations in [`supabase/migrations/`](supabase/migrations/) (`20261205000001`–`20261208000001`) must be applied to the target Supabase project (`supabase migration list --remote` = `0` pending).
2. **Hosted Next.js Environment:** Configure `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `GEMINI_API_KEY`, and `GEMINI_MODEL` in your hosting provider; keep `/api/analysis` route runtime budget aligned with hosted timeout limits (`MAX_SYNC_ANALYSIS_SOURCES` guard in [`src/lib/env.server.ts`](src/lib/env.server.ts)).
3. **Production Supabase Hardening:** Enable Supabase Auth Leaked Password Protection (`auth_leaked_password_protection` advisor warning) and keep email confirmation enabled on production sign-ups.

## Known MVP Limitations

- Developer-controlled workflow only; no client-facing portal or automated external email/Slack dispatch in this MVP.
- The top-level [`/clarifications`](src/app/(workspace)/clarifications/page.tsx) navigation page displays a static placeholder; full project-scoped clarification management operates inside the `Clarifications` tab of `/projects/[projectId]`.
- `npm ci --dry-run` validates [`package-lock.json`](package-lock.json); if using `pnpm` locally, keep untracked lock/workspace files out of commits.

## Documentation

- [Architecture Overview](docs/ARCHITECTURE.md)
- [API Contracts](docs/API_CONTRACTS.md)
- [Phase 4 Integration Plan](docs/implementation/phase-4-integration-plan.md)
- [Supabase Development State](docs/deployment/supabase-development-state.md)
- [Team Development Workflow](docs/DEVELOPMENT_WORKFLOW.md)
