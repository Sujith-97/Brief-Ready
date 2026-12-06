# BriefReady Deployment & External-Service Verification Checklist

**Current Deployment Status:** Not yet deployed to Vercel (`main` contains the team foundation; feature services remain `501` stubs). Never mark deployment verified until tested against a live URL.

---

## 1. Environment Variables (Vercel & Local)

| Variable Name | Scope | Purpose | Required for CI? |
| :--- | :--- | :--- | :--- |
| `NEXT_PUBLIC_APP_URL` | Public (Client + Server) | Canonical base URL of the app (e.g., `http://localhost:3000` locally, Vercel deployment URL in prod) | Optional (`http://localhost:3000` in CI) |
| `NEXT_PUBLIC_SUPABASE_URL` | Public (Client + Server) | Supabase Cloud project URL for Auth & RLS-scoped PostgreSQL access | No (standalone CI); Yes (live tests/prod) |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public (Client + Server) | Supabase Cloud anon/publishable key used with user session cookies | No (standalone CI); Yes (live tests/prod) |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server-Only** (`src/lib/env.server.ts`) | Admin client key bypassing RLS for trusted server maintenance only | No (standalone CI); Optional server ops |
| `GEMINI_API_KEY` | **Server-Only** (`src/lib/env.server.ts`) | Google Gemini API key used strictly inside server Route Handlers / AI services | No (offline eval); Yes (live AI/prod) |
| `GEMINI_MODEL` | **Server-Only** (`src/lib/env.server.ts`) | Gemini model identifier (defaults to `gemini-2.5-flash`) | No |

> **Security Rule:** Never prefix `SUPABASE_SERVICE_ROLE_KEY` or `GEMINI_API_KEY` with `NEXT_PUBLIC_`. Never commit `.env.local` or secret values to Git or GitHub Actions.

---

## 2. External-Service Test Requirements

The following checks **cannot** run in secret-free CI and must be executed against a dedicated staging/test Supabase Cloud project and Gemini API key before release:

1. **Supabase Cloud Schema & RLS Isolation:**
   - Apply `supabase/migrations/20261205000001_initial_schema.sql` to the target Supabase Cloud project (`supabase db push` or SQL Editor).
   - Verify two separate test users (User A and User B) cannot read, update, or delete each other's projects, requirements, evidence, missing info, clarifications, briefs, checklist tasks, or readiness rows.
   - Verify `trg_checklist_tasks_require_approved` rejects tasks linked to `pending` / `rejected` / `needs_revision` requirements at the PostgreSQL layer.
2. **Live Gemini Structured Output Evaluation:**
   - Run `npm run eval:ai -- --live` with `GEMINI_API_KEY` configured in `.env.local`.
   - Confirm `Zod Schema-Valid Rate` and grounded evidence checks pass without fabricated evidence on `missingDecisions`.
3. **Full Live Playwright E2E Journey:**
   - Set `PLAYWRIGHT_LIVE_E2E=true`, `E2E_TEST_EMAIL`, `E2E_TEST_PASSWORD`, Supabase Cloud vars, and `GEMINI_API_KEY`.
   - Build (`npm run build`) and run `npm run test:e2e`.

---

## 3. Vercel Pre-Deploy & Post-Deploy Checklist

- [ ] **Git Integration:** Merge reviewed feature branches into `main` via PR with green GitHub Actions (`verify` + `e2e` jobs).
- [ ] **Vercel Project Setup:** Framework preset `Next.js`, install command `npm ci`, build command `npm run build`, Node.js `22.x`.
- [ ] **Vercel Env Vars:** Configure all 6 variables in Section 1 for Preview and Production environments (marking server keys sensitive).
- [ ] **Supabase Auth Redirect URLs:** Add the Vercel Production & Preview URLs to Supabase Auth -> URL Configuration -> Redirect URLs.
- [ ] **Post-Deploy Smoke Test (on live Vercel URL):**
  - [ ] Visit `/settings` and verify all 4 required env badges show `Configured` (no secret values rendered).
  - [ ] Sign up / sign in with a synthetic test account on `/login`.
  - [ ] Create a project, run Gemini analysis, verify Confirmed/Unclear/Missing + source evidence.
  - [ ] Verify AI `Confirmed` starts `Pending Developer Review`, approve a requirement, verify checklist task gating, review a clarification response, edit brief (`To be confirmed`), and inspect explainable readiness.
  - [ ] Record verified Vercel URL and date here once completed.
