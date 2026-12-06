# BriefReady

BriefReady is an AI-assisted requirements analysis, clarification tracking, brief authoring, and readiness verification platform built with Next.js App Router, TypeScript, Tailwind CSS, shadcn/ui, Supabase Cloud, and Google Gemini.

## Team Foundation Overview

This repository provides the shared architecture, strict TypeScript contracts, Zod validation schemas, Supabase Cloud SQL schema with Row Level Security (RLS), server-only Gemini integration points, starter UI shell, synthetic AI evaluation harness, and automated test suites for multi-developer Round 2 development.

### Key Architectural Principles

- **AI Confirmed != Developer Approved:** Gemini classification (`confirmed` / `unclear`) never substitutes for human developer approval (`pending` / `approved` / `rejected` / `needs_revision`).
- **Source Evidence & Missing Information Separation:** `Confirmed` and `Unclear` requirements require source evidence; unresolved gaps and missing decisions are modeled separately as `MissingInformation` (**To be confirmed**) without fabricated evidence.
- **Checklist Approval Gate:** Only developer-approved requirements can generate implementation checklist tasks (`canCreateChecklistTaskFromRequirement`, enforced in TypeScript and PostgreSQL trigger `trg_checklist_tasks_require_approved`).
- **Clarification Review Gate:** Client responses enter `pending_review` and require explicit developer review (`approved` / `rejected` / `needs_followup`) before updating scope.
- **Application-Layer Importance Scoring:** `(scopeImpact × 0.40) + (timeCostImpact × 0.25) + (dependencyImpact × 0.25) + (urgency × 0.10)` is computed deterministically in TypeScript (`src/lib/scoring/importance.ts`).
- **Explainable Readiness:** `evaluateStarterReadiness()` (`src/lib/scoring/readiness.ts`) returns structured `blocker`, `warning`, and `pass` reasons alongside readiness score and status.

## Quick Start

```bash
cp .env.example .env.local
npm ci
npm run verify
npm run eval:ai
npm run build
npm run dev
```

## Environment Variables

Copy `.env.example` to `.env.local` and supply real values locally (never commit `.env.local` or real keys):

| Variable | Scope | Purpose |
| :--- | :--- | :--- |
| `NEXT_PUBLIC_APP_URL` | Public (Client + Server) | Base URL of the application (`http://localhost:3000` locally) |
| `NEXT_PUBLIC_SUPABASE_URL` | Public (Client + Server) | Supabase Cloud project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public (Client + Server) | Supabase Cloud anon/publishable key |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-Only (`src/lib/env.server.ts`) | Supabase admin key bypassing RLS (server-only) |
| `GEMINI_API_KEY` | Server-Only (`src/lib/env.server.ts`) | Google Gemini API key for server-side extraction |
| `GEMINI_MODEL` | Server-Only (`src/lib/env.server.ts`) | Gemini model name (default: `gemini-2.5-flash`) |

## Verification & Test Commands

- `npm run typecheck` — Run TypeScript strict type checking (`tsc --noEmit`).
- `npm run lint` — Run ESLint (`eslint .`).
- `npm test` — Run Vitest unit and API integration suites (`tests/unit/`, `tests/integration/`).
- `npm run eval:ai` — Run the offline synthetic AI quality evaluation harness across all 5 scenario types + adversarial validation cases (`npm run eval:ai -- --live` runs live Gemini schema checks when `GEMINI_API_KEY` is set).
- `npm run verify` — Run `typecheck`, `lint`, and `test`.
- `npm run build` — Run production Next.js build (`next build`).
- `npm run test:e2e` — Run Playwright E2E tests (`tests/e2e/`). On Windows hosts where system Chrome is preferred over downloaded Chromium, set `PLAYWRIGHT_CHANNEL=chrome`. Set `PLAYWRIGHT_LIVE_E2E=true` with live Supabase/Gemini env vars to enable the live end-to-end journey spec.

## Known Limitations (Current Foundation State)

- **Service Stubs (`501 NOT_IMPLEMENTED`):** Persistence and Gemini service classes in `src/services/` are starter stubs awaiting Backend & AI feature-branch implementation; live Supabase RLS execution and live E2E journeys cannot complete until those branches integrate.
- **Importance Scale Alignment:** The current `main` foundation uses a `0–10` importance scale (`src/lib/scoring/importance.ts`, SQL `check` constraints, and `RequirementCard`), whereas the team Member PRD describes `0–100`; see `docs/TEST_PLAN.md` for coordination details.
- **Windows Host Vitest Native Addon Restriction:** On Windows hosts with strict Windows Application Control / Smart App Control policies blocking unsigned `.node` binaries (`@rollup/rollup-win32-x64-msvc/rollup.win32-x64-msvc.node`), `vitest run` is blocked at process startup locally while executing normally in Linux CI (`ubuntu-latest`).

## Team Contributions & Documentation

- **Architecture & Contracts:** [Architecture Overview](docs/ARCHITECTURE.md), [API Contracts](docs/API_CONTRACTS.md), [Team Development Workflow](docs/DEVELOPMENT_WORKFLOW.md)
- **QA, DevOps & Research (`monish-raj-m/qa-devops`):** [Test Plan & Traceability Matrix](docs/TEST_PLAN.md), [Security & Privacy QA Report](docs/SECURITY_QA_REPORT.md), [Deployment Checklist](docs/DEPLOYMENT_CHECKLIST.md), synthetic scenario fixtures (`src/lib/gemini/fixtures/synthetic-scenarios.ts`), AI evaluation harness (`src/lib/gemini/evaluation.ts`, `scripts/run-ai-eval.mjs`), unit/integration/security tests (`tests/unit/`, `tests/integration/`), Playwright E2E suites (`tests/e2e/`), and CI workflow updates (`.github/workflows/ci.yml`).

## AI / Tool Usage Disclosure

- All test fixtures in `src/lib/gemini/fixtures/synthetic-scenarios.ts` and `src/lib/gemini/fixtures/sample-analysis.ts` are **synthetic** inputs created for automated testing and schema/consistency evaluation—not real client transcripts or empirical user research.
- Automated QA suites, documentation, and evaluation scripts on `monish-raj-m/qa-devops` were authored with AI coding-assistant support and verified against the repository codebase and build/test tooling.
