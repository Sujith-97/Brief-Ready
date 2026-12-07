# BriefReady

BriefReady is an AI-powered project requirements analysis and management platform built with Next.js App Router, TypeScript, Tailwind CSS, Supabase Cloud, and Google Gemini. It helps developers review client instructions, extract and classify requirements, track missing information and clarification responses, generate structured project briefs, manage preparation checklists, and evaluate overall project readiness before development begins.

---

## A. Project Overview

Software projects frequently encounter scope creep and misunderstandings when raw client instructions are ambiguous or incomplete. BriefReady provides a structured pre-development workflow:

1. Capture project metadata and raw client instructions.
2. Extract, classify, and detect gaps in project requirements (AI-assisted analysis pipeline).
3. Review, approve, or flag extracted requirements alongside missing-information cards.
4. Generate client clarification questions and track submitted answers.
5. Synthesize a versioned Project Brief summarizing project context and scope.
6. Track preparation tasks in an Interactive Development Checklist.
7. Compute a Project Readiness evaluation across confirmed requirements, resolved blockers, clarification status, and checklist completion.

---

## B. Main Features

- **Authentication & User Sessions**: Email/password sign-up and sign-in (`/login`, `/signup`) backed by Supabase Auth SSR cookies, middleware session refresh (`src/middleware.ts`), and user profile display.
- **Dashboard (`/dashboard`)**: Workspace KPI metric strip, readiness overview, recent projects table/cards, and actionable insights panel.
- **Projects Management (`/projects`, `/projects/new`, `/projects/[projectId]`)**: Searchable/filterable project directory, multi-field new project creation form (`client_name`, `project_type`, `deadline`, `raw_instructions`, etc.), and a tabbed single-project workspace.
- **Requirements Analysis & Review**: Categorized requirement cards (`functional`, `non_functional`, `constraint`, `assumption`, `out_of_scope`), clarity status badges, evidence quotes from client instructions, approval actions, and missing-information blockers.
- **Clarifications Management (`/clarifications` and Project Clarifications tab)**: Client-facing clarification queue with priority/status filters (`pending`, `sent`, `answered`, `resolved`, `dismissed`), copyable client questions, and response recording.
- **Structured Project Brief**: Structured brief viewer/editor sections (`overview`, `target_users`, `core_features`, `constraints`, `risks`, `success_criteria`) with versioning support in Supabase.
- **Interactive Development Checklist & Readiness Dashboard**: Preparation task management (`ChecklistTask`) and live readiness score breakdown (`ReadinessPanel`) evaluating confirmed vs. unclear requirements, unresolved blockers, answered clarifications, and completed tasks.
- **Workspace Settings & Error Resilience (`/settings`)**: Account/environment visibility, custom error boundaries (`src/app/error.tsx`, `src/app/(workspace)/error.tsx`), and custom `404` handler (`src/app/not-found.tsx`).

---

## C. Technology Stack

| Layer | Technology |
| --- | --- |
| **Framework** | Next.js 15 (`^15.3.3` in `package.json`, App Router, React 19 `^19.1.0`) |
| **Language** | TypeScript (`^5.8.3`, strict mode) |
| **Styling & UI** | Tailwind CSS (`^4.1.0`), Radix UI Slot (`@radix-ui/react-slot`), Lucide Icons (`lucide-react`), `class-variance-authority`, `clsx`, `tailwind-merge` |
| **Validation** | Zod (`^3.25.0`) |
| **Backend & Database** | Supabase Cloud (`@supabase/supabase-js`, `@supabase/ssr`) with PostgreSQL + Row Level Security (RLS) |
| **AI Integration** | Google Gemini SDK (`@google/genai`) configured for `gemini-2.5-flash` (server-side only) |
| **Testing** | Vitest (`^3.1.3`) for unit/integration tests, Playwright (`@playwright/test`) for E2E tests |
| **Code Quality** | ESLint (`eslint-config-next`), TypeScript compiler (`tsc --noEmit`) |

---

## D. Project Architecture

```text
Brief-Ready/
├── .github/workflows/ci.yml        # GitHub Actions CI (typecheck, lint, test, build)
├── docs/                           # Architecture, API contracts, team workflow docs
├── supabase/migrations/            # SQL schema, RLS policies, triggers, and indexes
├── tests/                          # Unit, integration, and Playwright E2E test suites
├── next.config.ts                  # Security headers and Next.js configuration
├── .env.example                    # Template for required environment variables
└── src/
    ├── app/
    │   ├── (auth)/                 # Public authentication routes (/login, /signup)
    │   ├── (workspace)/            # Authenticated app shell routes (/dashboard, /projects, /clarifications, /settings)
    │   ├── api/                    # REST route handlers (/api/projects, /requirements, /clarifications, /brief, /tasks, /readiness, /analysis)
    │   ├── error.tsx               # Global error boundary
    │   ├── not-found.tsx           # Global 404 page
    │   └── layout.tsx              # Root layout and metadata
    ├── components/                 # Feature UI components (auth, dashboard, projects, requirements, clarifications, brief, checklist, ui)
    ├── lib/
    │   ├── api/                    # Standardized JSON response & route error wrappers
    │   ├── auth/                   # Server session helpers & ownership checks
    │   ├── env.ts / env.server.ts  # Zod-validated public & server-only env parsing
    │   ├── gemini/                 # Gemini client factory & fixture samples
    │   ├── scoring/                # Requirement importance & readiness score calculators
    │   ├── supabase/               # Browser client, SSR server client, middleware session helper
    │   └── validation/             # Zod schemas for projects, requirements, clarifications, briefs, tasks
    ├── prompts/                    # Gemini prompt builders for extraction, classification, missing info
    ├── services/                   # Backend service layer interfaces & implementations (currently 501 starter stubs)
    ├── types/                      # Domain, API, database, AI, and enum TypeScript types
    └── middleware.ts               # Root Next.js middleware for Supabase SSR session refresh
```

- **Auth & Access Control**: Supabase Auth manages user sessions via HTTP cookies refreshed in `src/middleware.ts`. Server components and data loaders call `requireAuthenticatedUser()` (`src/lib/auth/session.ts`), and project/resource loaders verify `user_id` ownership alongside PostgreSQL RLS policies.
- **Public vs. Server Secrets**: Public env vars are accessed via `getPublicEnv()` (`src/lib/env.ts`), while `SUPABASE_SERVICE_ROLE_KEY` and `GEMINI_API_KEY` are strictly isolated to `src/lib/env.server.ts` (protected by `import "server-only"`).

---

## E. Installation Instructions

### Prerequisites

- **Node.js**: Version 22 LTS recommended (matches `.github/workflows/ci.yml`; Node 20+ required for Next.js 15).
- **npm**: Included with Node.js.
- **Git**: For cloning and working on feature branches.
- **Supabase Cloud Project** and **Google Gemini API Key** (for full backend/AI features).

### Setup Steps

```bash
git clone <repository-url>
cd Brief-Ready
npm ci
```

---

## F. Environment Variables

Copy `.env.example` to `.env.local` for local development (never commit `.env.local`; it is excluded by `.gitignore`).

```bash
cp .env.example .env.local
```

| Variable Name | Scope | Required | Description |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_APP_URL` | Public (Client & Server) | Yes | Base URL of the app (`http://localhost:3000` locally; production HTTPS URL in hosting). |
| `NEXT_PUBLIC_SUPABASE_URL` | Public (Client & Server) | Yes | Your Supabase project URL (`https://<project-ref>.supabase.co`). |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public (Client & Server) | Yes | Your Supabase anonymous/publishable API key. |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server-Only Secret** | For privileged server operations | Supabase service role key. **Never expose to client code or prefix with `NEXT_PUBLIC_`.** |
| `GEMINI_API_KEY` | **Server-Only Secret** | For AI analysis | Google AI Studio / Gemini API key used by server-side Gemini services. |
| `GEMINI_MODEL` | **Server-Only** | Optional | Gemini model ID; defaults to `gemini-2.5-flash` if omitted. |

---

## G. Running the Application Locally

Start the Next.js development server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### Useful Development & QA Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Next.js development server |
| `npm run typecheck` | Run TypeScript type checking (`tsc --noEmit`) |
| `npm run lint` | Run ESLint across the repository (`eslint .`) |
| `npm run test` | Run Vitest unit and integration test suites (`vitest run`) |
| `npm run verify` | Run `typecheck`, `lint`, and `test` sequentially |
| `npm run test:e2e` | Run Playwright E2E tests (expects production build / starts port `3100`) |

---

## H. Database Setup (Supabase Cloud)

BriefReady uses **Supabase Cloud** exclusively (no local Supabase Docker stack is configured in this repository).

1. Create a project in [Supabase Cloud](https://supabase.com/dashboard).
2. Apply the SQL migrations in exact chronological order via the Supabase SQL Editor or Supabase CLI (`supabase db push`):
   - [20261205000001_initial_schema.sql](supabase/migrations/20261205000001_initial_schema.sql) — creates the 9 core tables (`profiles`, `projects`, `ai_analyses`, `requirements`, `missing_information`, `clarification_questions`, `project_briefs`, `development_tasks`, `readiness_evaluations`), custom enum types, updated-at/profile triggers, and Row Level Security (RLS) policies.
   - [20261207000001_indexes_and_brief_version_constraint.sql](supabase/migrations/20261207000001_indexes_and_brief_version_constraint.sql) — adds composite lookup indexes and enforces unique `(project_id, version)` constraints on `project_briefs`.
3. Verify in **Authentication -> Providers** that Email/Password auth is enabled.
4. Configure **Authentication -> URL Configuration**:
   - **Site URL**: Your deployed production URL (or `http://localhost:3000` for local dev).
   - **Redirect URLs**: Add both local (`http://localhost:3000/**`) and production (`https://<your-domain>/**`) callback/workspace routes (`/login`, `/signup`, `/dashboard`).

---

## I. Production Build Verification

To create and run a production build in a local or CI/CD environment with full Node.js process permissions:

```bash
npm run build
npm run start
```

- `next.config.ts` enables `reactStrictMode: true`, disables `X-Powered-By`, configures security response headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `X-DNS-Prefetch-Control`, `Permissions-Policy`), and sets `distDir: process.env.NEXT_DIST_DIR || ".next"`.
- Note: Static analysis and tests (`npm run verify`) run cleanly (`tsc --noEmit`, `eslint .`, `vitest run`). In constrained/sandboxed Windows OneDrive environments, `next build` may stall during compilation; run `npm run build` on a clean local filesystem or CI runner (such as `.github/workflows/ci.yml`) before production release.

---

## J. Deployment Handover

Deployment to production is handled by the team leader. Full handover instructions—covering hosting recommendations, required environment variables, Supabase setup, Auth redirect URLs, GitHub branch workflow (`nithish/frontend-ui` -> `main`), post-deployment smoke tests, and remaining engineering tasks—are documented in:

- **[DEPLOYMENT_HANDOVER.md](DEPLOYMENT_HANDOVER.md)**
- Additional reference docs: [Architecture Overview](docs/ARCHITECTURE.md), [API Contracts](docs/API_CONTRACTS.md), [Team Development Workflow](docs/DEVELOPMENT_WORKFLOW.md)

---

## K. Known Limitations

1. **Backend & AI Service Layer Currently Stubbed (`501 NOT_IMPLEMENTED`)**:
   - All 9 service implementations in `src/services/` (`SupabaseProjectService`, `SupabaseRequirementService`, `SupabaseClarificationService`, `SupabaseBriefService`, `SupabaseChecklistService`, `SupabaseReadinessService`, `GeminiExtractionService`, `GeminiClassificationService`, `GeminiMissingInfoService`) currently throw `NotImplementedServiceError` (`HTTP 501`).
   - Consequently, write/mutation endpoints under `src/app/api/*` (`/api/projects`, `/api/requirements`, `/api/clarifications`, `/api/brief`, `/api/tasks`, `/api/readiness`, `/api/analysis`) return `501` until backend and AI service implementations are completed.
2. **Environment Configuration Required at Runtime**:
   - Without `.env.local` or configured hosting environment variables (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`), Supabase client initialization falls back cleanly for unauthenticated rendering, while authenticated workspace data operations require valid Supabase Cloud credentials.
3. **Production Build & E2E Execution Pending Clean Host/CI Run**:
   - `npm run build` and `npm run test:e2e` must be executed in a non-sandboxed CI or local Node.js environment outside OneDrive/sandbox file-locking restrictions prior to merging to `main`.
