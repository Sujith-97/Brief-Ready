# BriefReady Architecture

BriefReady is a Next.js App Router application backed by **Supabase Cloud** (Auth + PostgreSQL with Row Level Security) and **Google Gemini API** (server-only structured extraction and gap analysis).

## Folder Structure

```text
src/
  app/
    (auth)/login, signup        # Supabase Auth pages
    (workspace)/                # Authenticated app shell routes
      dashboard/                # Overview metrics and workspace entry
      projects/                 # Project list, /new, and /[projectId] workspace
      clarifications/           # Cross-project clarification review queue
      settings/                 # Public/server env configuration diagnostics
    api/                        # Next.js Route Handlers (REST JSON envelope)
  components/
    ui/                         # shadcn/ui primitives (Button, Card, Badge, etc.)
    layout/                     # AppShell, PageHeader, EmptyState
    projects/                   # ProjectForm, ProjectWorkspaceShell
    requirements/               # RequirementCard, Evidence, StatusBadge, ApprovalActions, MissingInformationCard
    clarifications/             # ClarificationCard
    brief/                      # BriefSection
    checklist/                  # ChecklistTask, ReadinessPanel
    auth/                       # AuthForm
  lib/
    api/                        # Consistent response envelopes, error handler, validation helpers
    auth/                       # Supabase user session & ownership guards
    gemini/                     # Server-only Google GenAI client & synthetic test fixtures
    scoring/                    # Deterministic weighted importance formula & readiness evaluation
    supabase/                   # Browser client, Server SSR/Admin clients, middleware session helper
    validation/                 # Canonical Zod schemas matching src/types/
    domain-guards.ts            # Cross-module business invariants
    env.ts / env.server.ts      # Strict public vs server-only env parsing
  prompts/                      # Versioned Gemini prompt builders
  services/                     # Service interfaces + starter implementations (domain + AI)
  types/                        # Canonical enums, domain interfaces, AI output types, DB schema types
supabase/
  migrations/                   # Cloud PostgreSQL DDL + RLS policies (no local Docker setup)
tests/
  unit/                         # Vitest unit tests (scoring, schemas, domain invariants)
  integration/                  # Vitest Route Handler contract tests
  e2e/                          # Playwright browser smoke tests
docs/                           # Architecture, API contracts, and team workflow
```

## Request & Data Flow

1. **Frontend -> Backend Route Handlers**
   - Client components in `src/components/` and pages in `src/app/` invoke `/api/*` Route Handlers with JSON payloads validated against the shared Zod schemas in `src/lib/validation/`.
   - All responses follow `{ ok: true, data, meta }` or `{ ok: false, error: { code, message, details }, meta }`.

2. **Backend -> Supabase Cloud**
   - Route Handlers authenticate the caller via `requireAuthenticatedUser()` (`src/lib/auth/session.ts`) backed by `@supabase/ssr` (`src/lib/supabase/server.ts`).
   - User-scoped queries execute under the authenticated Supabase session so PostgreSQL Row Level Security (`auth.uid() = owner_id`) isolates records per owner.
   - `SUPABASE_SERVICE_ROLE_KEY` is restricted to `src/lib/env.server.ts` / `createSupabaseAdminClient()` (enforced via `"server-only"`).

3. **Backend -> Google Gemini API**
   - Gemini access lives strictly on the server inside `src/lib/gemini/client.ts` and `src/services/ai/`.
   - Prompt builders in `src/prompts/` generate structured prompts for extraction, classification + 4-factor rating, and missing-information analysis.
   - Responses are parsed using `aiAnalysisStructuredOutputSchema` (`src/lib/validation/ai-analysis.ts`).
   - **Weighted importance scores are always calculated in TypeScript** (`src/lib/scoring/importance.ts`), never by Gemini.

## Non-Negotiable Domain Rules & Shared Contracts

All modules share exact enums and interfaces from `src/types/`:

- **AI Confirmed != Developer Approved:** Extracted requirements enter with `classification: "confirmed" | "unclear"` and `approvalStatus: "pending"`. Only human developer sign-off sets `approvalStatus: "approved"`.
- **Missing Information != Requirement:** Unresolved gaps are stored in `missing_information` (`MissingInformation`), never as fabricated `Requirement` rows.
- **Checklist Task Gate:** `canCreateChecklistTaskFromRequirement()` requires `approvalStatus === "approved"`.
- **Clarification Review Gate:** Client answers enter `clarification_responses` with `reviewStatus: "pending_review"` and require developer review before altering requirements or briefs.
- **Explainable Readiness:** `ReadinessAssessment` always includes structured `reasons` (`blocker`, `warning`, `pass`) alongside the score and metrics.
- **Importance Formula:**
  `(scopeImpact × 0.40) + (timeCostImpact × 0.25) + (dependencyImpact × 0.25) + (urgency × 0.10)`
