# BriefReady

BriefReady is an AI-assisted requirements analysis, clarification tracking, brief authoring, and readiness verification platform built with Next.js App Router, TypeScript, Tailwind CSS, shadcn/ui, Supabase Cloud, and Google Gemini.

## Team Foundation Overview

This repository provides the shared architecture, strict TypeScript contracts, Zod validation schemas, Supabase Cloud SQL schema with Row Level Security (RLS), server-only Gemini integration points, starter UI shell, and automated test setup for multi-developer Round 2 development.

### Key Architectural Principles

- **AI Confirmed != Developer Approved:** Gemini classification (`confirmed` / `unclear`) never substitutes for human developer approval (`pending` / `approved` / `rejected` / `needs_revision`).
- **Missing Information != Requirement:** Unresolved gaps and missing decisions are modeled as a separate `MissingInformation` entity.
- **Checklist Approval Gate:** Only developer-approved requirements can generate implementation checklist tasks.
- **Clarification Review Gate:** Client responses require explicit developer review (`pending_review` -> `approved` / `rejected` / `needs_followup`).
- **Application-Layer Importance Scoring:** `(scopeImpact × 0.40) + (timeCostImpact × 0.25) + (dependencyImpact × 0.25) + (urgency × 0.10)` is computed deterministically in TypeScript (`src/lib/scoring/importance.ts`).

## Quick Start

```bash
cp .env.example .env.local
npm install
npm run verify
npm run dev
```

## Documentation

- [Architecture Overview](docs/ARCHITECTURE.md)
- [API Contracts](docs/API_CONTRACTS.md)
- [Team Development Workflow](docs/DEVELOPMENT_WORKFLOW.md)
