# BriefReady Team Development Workflow

This foundation on `main` provides shared TypeScript types, Zod contracts, Supabase Cloud migrations, starter UI components, API envelopes, and test harnesses for four parallel developer tracks.

## Prerequisites

1. Copy `.env.example` to `.env.local` and supply your **Supabase Cloud** project URL, anon key, service-role key, and **Google Gemini** API key.
2. Apply all nine SQL migrations under `supabase/migrations/` in exact chronological order (`20261205000001_initial_schema.sql` followed by `20261206000001` through `20261206000008`) to your Supabase Cloud database via the Supabase SQL Editor or Supabase CLI linked to your cloud project (`supabase db push`). (Note: `docs/supabase-cloud-deployment.sql` bundles the first six files `20261205000001`–`20261206000005`; `000006`–`000008` must follow in order, and `000007` is idempotent/safe to rerun for repairs.) **Do not add a local Supabase Docker setup.**
3. Install dependencies and verify baseline checks:
   ```bash
   npm install
   npm run verify
   npm run build
   ```

## Branching Convention (4 Team Members)

After the project owner commits and pushes this foundation to `main`, each developer creates a dedicated branch from `main`:

```bash
git checkout main
git pull origin main
git checkout -b feat/<module>-<your-name>
```

Suggested module ownership:
- **Member 1 (Projects & Auth / Persistence):** `src/services/project.service.ts`, `/api/projects`, auth session UX, `/projects` & `/dashboard` data loading.
- **Member 2 (AI Analysis & Extraction):** `src/services/ai/*`, `src/prompts/*`, `/api/analysis`, Gemini structured response persistence.
- **Member 3 (Requirements Review & Clarifications):** `src/services/requirement.service.ts`, `src/services/clarification.service.ts`, `/api/requirements`, `/api/clarifications`, approval & review workflows.
- **Member 4 (Brief, Checklist & Readiness):** `src/services/brief.service.ts`, `src/services/checklist.service.ts`, `src/services/readiness.service.ts`, `/api/brief`, `/api/tasks`, `/api/readiness`, `src/lib/scoring/readiness.ts`.

## Testing Your Module

- **TypeScript strict check:** `npm run typecheck`
- **ESLint:** `npm run lint`
- **Unit & Integration Tests (Vitest):** `npm test`
  - Mock external Gemini / Supabase network calls in unit tests; validate real Zod schemas and domain invariants (`src/lib/domain-guards.ts`, `src/lib/scoring/importance.ts`).
- **End-to-End Tests (Playwright):**
  - Build first (`npm run build`), then run `npm run test:e2e`.

## Pull Request & Merge Guidelines

1. **Never bypass shared contracts:** Import domain types from `@/types` and Zod schemas from `@/lib/validation`. If a contract must change, coordinate across the team in a small dedicated PR first.
2. **Preserve server-only boundaries:** Never import `src/lib/env.server.ts`, `src/lib/gemini/client.ts`, or `createSupabaseAdminClient()` from `"use client"` files.
3. **Require green CI checks:** All PRs into `main` must pass `typecheck`, `lint`, `test`, and `build` in GitHub Actions before review approval.
4. **Peer review:** Require at least one teammate review verifying RLS/ownership checks, error envelope compliance (`ApiSuccessResponse` / `ApiErrorResponse`), and domain invariants (AI confirmed != developer approved; checklist tasks require approved requirements).
