# BriefReady — Live Supabase Development Database State

**Inspection Date:** `2026-12-07` (Initial baseline `UTC 13:02–13:05`; updated post-Migration `000009` `UTC 15:58–16:04`, post-Migration `000010` P4.8.1 `UTC 18:31–18:35`, and post-Migration `000011` P4.9)
**Target Project:** `Brief Ready Development`
**Project Ref:** `ubgompdlvsubvhatafao`
**Region:** `ap-northeast-2`
**Database Engine:** PostgreSQL `17.12.0.002` (`release_channel: ga`, status `ACTIVE_HEALTHY`, CLI `linked: true`)
**Out-of-Scope Project:** Shared legacy project `goakutrlwnzyfevxcsip` (strictly excluded)

---

## Epistemic Basis & Scope Distinction

This document separates verified live catalog evidence from migration intent and pending application work:

- **Verified live database facts:** Directly observed via `supabase projects list`, `supabase migration list --remote`, `supabase db push --remote=ubgompdlvsubvhatafao`, and live SQL queries against PostgreSQL system catalogs (`pg_class`, `pg_attribute`, `pg_constraint`, `pg_index`, `pg_trigger`, `pg_proc`, `pg_policies`, `pg_namespace`, `pg_roles`, `supabase_migrations.schema_migrations`) on `ubgompdlvsubvhatafao`.
- **Expected migration-defined behavior:** Workflow semantics and PL/pgSQL business invariants encoded inside migrations `000001`–`000011` (with `000001`–`000008` verified live in Phase 3.3.3, `000009` in `P4.2.6`, `000010` in `P4.8.1`, and `000011` in `P4.9`).
- **Application-level assumptions:** Next.js/TypeScript runtime usage expected across Phase 4 based on `src/types/database.ts`, Zod schemas in `src/lib/validation/`, and service classes in `src/services/`.
- **Unverified items:** Production environment deployment and hosted Auth email confirmation flows remain outside this dev-environment verification (`P4.11` completed local/dev browser E2E verification across live Supabase Cloud `ubgompdlvsubvhatafao` and live Gemini AI on `2026-12-08`; see Section 14).

---

## 1. Project Identity & Live Baseline Snapshot

### Linked Project Confirmation (`supabase projects list`)

- `id` / `ref`: `ubgompdlvsubvhatafao` (`linked: true`)
- `name`: `Brief Ready Development`
- `region`: `ap-northeast-2`
- `status`: `ACTIVE_HEALTHY`
- `database.version`: `17.12.0.002` (`postgres_engine: 17`, `release_channel: ga`)

### Live Table Row Count Snapshot (Verified `2026-12-07`)

All rows currently present in `ubgompdlvsubvhatafao` originate from the synthetic Phase 3.3.3 behavioral security verification fixture (`b33p33_1796646353900_851a90`) pending Phase 3.3.4 teardown (`0` production or user rows):

| Relation | Row Count | Notes |
| :--- | :---: | :--- |
| `auth.users` | `2` | Synthetic test users (`userA`, `userB`) retained by `ON DELETE RESTRICT` |
| `public.projects` | `2` | Both synthetic test projects archived (`status = 'archived'`) |
| `public.project_sources` | `2` | Run-referenced source records |
| `public.analysis_runs` | `3` | `2` `completed`, `1` `failed` |
| `public.analysis_run_sources` | `3` | Run-scoped source snapshots |
| `public.requirements` | `6` | Lifecycle/evidence/supersession verification records |
| `public.requirement_evidence` | `6` | Provenance-linked evidence records |
| `public.requirement_briefs` | `1` | Test brief `v1` |
| `public.readiness_assessments` | `1` | Test readiness snapshot |
| `public.clarification_questions` | `1` | Referenced by approved evidence provenance (`23503` on delete) |
| `public.clarification_responses` | `2` | `1` `approved`, `1` `pending_review` |
| `public.missing_information` | `0` | Cleaned via user JWT |
| `public.missing_information_requirements` | `0` | Cleaned via user JWT |
| `public.checklist_tasks` | `0` | Cleaned via user JWT |

---

## 2. Migration History (`0` Pending, `0` Discrepancy)

Both `supabase migration list --remote` and `SELECT version, name FROM supabase_migrations.schema_migrations` confirm all `12` local migration files match remote applied history cleanly (`000011` applied in `P4.9`):

| Version | Migration Name | Local File (`supabase/migrations/`) | Verified Local SHA-256 | Remote Status |
| :--- | :--- | :--- | :--- | :--- |
| `20261205000001` | `initial_schema` | [`20261205000001_initial_schema.sql`](../../supabase/migrations/20261205000001_initial_schema.sql) | `6e5720105d8252989aedfc6c831d46af6d8ba78b237d449d7a0d27131d69f3d6` | Applied |
| `20261207000001` | `fix_rls_and_trigger_hardening` | [`20261207000001_fix_rls_and_trigger_hardening.sql`](../../supabase/migrations/20261207000001_fix_rls_and_trigger_hardening.sql) | `d3fe39914ab33a3c97d4f8a2d3c098bc5a551ebc0c671ae65bd0a0b8349f50e3` | Applied |
| `20261207000002` | `project_sources_and_analysis_runs` | [`20261207000002_project_sources_and_analysis_runs.sql`](../../supabase/migrations/20261207000002_project_sources_and_analysis_runs.sql) | `16c510781929f77438c74641a617c031aa95a1d06c86bcb1472a5ed77d141149` | Applied |
| `20261207000003` | `requirements_lifecycle_evidence_and_conflicts` | [`20261207000003_requirements_lifecycle_evidence_and_conflicts.sql`](../../supabase/migrations/20261207000003_requirements_lifecycle_evidence_and_conflicts.sql) | `30040cf9457aedb86fdfd9883e0f7caaac98840a2bdab808052ae501b48b5b84` | Applied |
| `20261207000004` | `readiness_metrics_and_checklist_refinements` | [`20261207000004_readiness_metrics_and_checklist_refinements.sql`](../../supabase/migrations/20261207000004_readiness_metrics_and_checklist_refinements.sql) | `1ec764529cdba9ccefe3e1baa201283b00dfef31e8854a0a38f9139aff262954` | Applied |
| `20261207000005` | `transactional_rpcs` | [`20261207000005_transactional_rpcs.sql`](../../supabase/migrations/20261207000005_transactional_rpcs.sql) | `74dad2a2e97373852cbd91ede5c7fffdd2badb195d85641ac9b9fd36e3c36a80` | Applied |
| `20261207000006` | `security_and_transactional_remediation` | [`20261207000006_security_and_transactional_remediation.sql`](../../supabase/migrations/20261207000006_security_and_transactional_remediation.sql) | `4d46b8bcf0f4795a8b77e9a1d209b76bf5102d63d311308f35e21be29582ab03` | Applied |
| `20261207000007` | `role_grants_and_privilege_hardening` | [`20261207000007_role_grants_and_privilege_hardening.sql`](../../supabase/migrations/20261207000007_role_grants_and_privilege_hardening.sql) | `c0ce485c8b5b94a79e3abb93cda2d2bebf8e17e11e6c8db86dc6a796dbf6a58c` | Applied |
| `20261207000008` | `fix_analysis_run_greatest_least` | [`20261207000008_fix_analysis_run_greatest_least.sql`](../../supabase/migrations/20261207000008_fix_analysis_run_greatest_least.sql) | `edf5f4d038f6c221ef7bb90f3a313e5c43f89453539a7c86a64624330699aa9c` | Applied |
| `20261207000009` | `project_source_write_rpcs` | [`20261207000009_project_source_write_rpcs.sql`](../../supabase/migrations/20261207000009_project_source_write_rpcs.sql) | `3818b6bb61856b3edf2f2802470136814254041060578c31eac5b2fa74e3bce4` | Applied (`P4.2.6`) |
| `20261207000010` | `enforce_finalized_brief_immutability` | [`20261207000010_enforce_finalized_brief_immutability.sql`](../../supabase/migrations/20261207000010_enforce_finalized_brief_immutability.sql) | `fafc4b5f6579cc6c687dc540da9b70672026e659d77363de61578eee808c183f` | Applied (`P4.8.1`) |
| `20261207000011` | `checklist_task_generation` | [`20261207000011_checklist_task_generation.sql`](../../supabase/migrations/20261207000011_checklist_task_generation.sql) | `60875a3a3458df635751e21e6cea2516004d30f8087e30cc0ce7db481774a334` | Applied (`P4.9`) |

---

## 3. Table & Relationship Inventory (13 Public Tables)

All `13` tables reside in schema `public`, are owned by `postgres`, have `relrowsecurity = true` and `relforcerowsecurity = false`, and enforce `118` live constraints (`13` PK, `41` FK, `11` UNIQUE, `53` CHECK).

### 3.1 `public.projects` (`10` columns)
- **Columns:**
  - `id uuid NOT NULL DEFAULT gen_random_uuid()` (PK)
  - `owner_id uuid NOT NULL` -> `auth.users(id)` `ON DELETE CASCADE`
  - `name text NOT NULL`
  - `client_name text NULL`
  - `summary text NOT NULL DEFAULT ''::text`
  - `raw_input_text text NOT NULL DEFAULT ''::text` *(legacy single-input field)*
  - `status text NOT NULL DEFAULT 'draft'::text`
  - `readiness_score numeric(5,2) NULL` *(legacy cached score field)*
  - `created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now())`
  - `updated_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now())`
- **Constraints:** `projects_pkey`, `projects_owner_id_fkey` (`CASCADE`), `projects_readiness_score_check` (`0..100`), `projects_status_check` (`draft | analyzing | awaiting_clarification | in_review | ready | archived`).

### 3.2 `public.project_sources` (`10` columns)
- **Columns:**
  - `id uuid NOT NULL DEFAULT gen_random_uuid()` (PK)
  - `project_id uuid NOT NULL` -> `projects(id)` `CASCADE`
  - `owner_id uuid NOT NULL` -> `auth.users(id)` `CASCADE`
  - `source_type text NOT NULL`, `source_label text NOT NULL`, `content_hash text NOT NULL`, `raw_text text NOT NULL`, `char_count integer NOT NULL`
  - `created_at`, `updated_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now())`
- **Unique & Check Constraints:** `uq_project_sources_composite_ownership` `UNIQUE (id, project_id, owner_id)`, `uq_project_sources_dedup` `UNIQUE (project_id, source_type, source_label, content_hash)`; checks on `char_count >= 0`, non-empty `content_hash`, trimmed `source_label` (`1..160`), `source_type` (`transcript | document | email | note | clarification`).

### 3.3 `public.analysis_runs` (`21` columns)
- **Columns:**
  - `id uuid NOT NULL DEFAULT gen_random_uuid()` (PK)
  - `project_id uuid NOT NULL` -> `projects(id)` **`ON DELETE RESTRICT`**
  - `owner_id uuid NOT NULL` -> `auth.users(id)` **`ON DELETE RESTRICT`**
  - `idempotency_key text NOT NULL`, `request_hash text NOT NULL`
  - `reanalysis_mode text NOT NULL DEFAULT 'append'::text`
  - `status text NOT NULL DEFAULT 'running'::text`
  - `project_summary_used text NULL`, `prompt_versions jsonb NOT NULL DEFAULT '{}'::jsonb`, `model_name text NOT NULL`
  - `claim_token uuid NULL`, `attempt_number integer NOT NULL DEFAULT 1`, `lease_expires_at timestamptz NULL`
  - `analysis_summary text NULL`, `result_summary jsonb NULL`, `error_code text NULL`, `error_message text NULL`
  - `started_at timestamptz NULL DEFAULT timezone('utc'::text, now())`, `completed_at timestamptz NULL`
  - `created_at`, `updated_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now())`
- **Unique & Check Constraints:** `uq_analysis_runs_project_owner_idempotency` `UNIQUE (project_id, owner_id, idempotency_key)`; checks `attempt_number >= 1`, `char_length(idempotency_key) 1..128`, `reanalysis_mode` (`append | supersede_pending`), non-empty `request_hash`, `status` (`running | completed | failed`), `chk_analysis_runs_active_lease_required`, `chk_analysis_runs_terminal_completion_time`.

### 3.4 `public.analysis_run_sources` (`12` columns)
- **Columns:**
  - `id uuid NOT NULL DEFAULT gen_random_uuid()` (PK)
  - `analysis_run_id uuid NOT NULL` -> `analysis_runs(id)` **`RESTRICT`**
  - `project_source_id uuid NOT NULL` (composite FK `(project_source_id, project_id, owner_id)` -> `project_sources(id, project_id, owner_id)` **`RESTRICT`**)
  - `project_id uuid NOT NULL` -> `projects(id)` **`RESTRICT`**
  - `owner_id uuid NOT NULL` -> `auth.users(id)` **`RESTRICT`**
  - `source_temp_key text NOT NULL`, `source_label text NOT NULL`, `source_type text NOT NULL`, `source_text text NOT NULL`, `character_count integer NOT NULL`, `order_index integer NOT NULL`
  - `created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now())`
- **Unique & Check Constraints:** `uq_analysis_run_sources_authoritative_provenance` `UNIQUE (id, analysis_run_id, source_temp_key, project_id, owner_id, source_type, source_label)`, `uq_analysis_run_sources_evidence_composite` `UNIQUE (id, analysis_run_id, source_temp_key, project_id)`, `uq_analysis_run_sources_run_order` `UNIQUE (analysis_run_id, order_index)`, `uq_analysis_run_sources_run_temp_key` `UNIQUE (analysis_run_id, source_temp_key)`, plus partial functional unique index `uq_analysis_run_sources_type_label`; checks on `character_count >= 0`, `order_index >= 0`, `source_temp_key` (`1..60`), `source_label` (`1..140`), `source_type`.

### 3.5 `public.requirements` (`29` columns)
- **Columns:**
  - Core: `id uuid NOT NULL DEFAULT gen_random_uuid()`, `project_id uuid NOT NULL` (`CASCADE`), `owner_id uuid NOT NULL` (`CASCADE`), `code text NOT NULL`, `title text NOT NULL`, `description text NOT NULL`, `category text NOT NULL`, `classification text NOT NULL`, `approval_status text NOT NULL DEFAULT 'pending'::text`
  - Scoring: `scope_impact`, `time_cost_impact`, `dependency_impact`, `urgency`, `weighted_importance_score` (`numeric(4,2) NOT NULL`), `priority_band text NOT NULL DEFAULT 'medium'::text`, `importance_rationale text NULL`, `factor_rationales jsonb NULL`
  - Review/Provenance/Conflicts: `reviewer_notes text NULL`, `approved_by uuid NULL` (`SET NULL` -> `auth.users(id)`), `approved_at timestamptz NULL`, `analysis_run_id uuid NULL` (`RESTRICT` -> `analysis_runs(id)`), `ambiguity_notes text NULL`, `superseded_by_run_id uuid NULL` (`RESTRICT` -> `analysis_runs(id)`), `superseded_at timestamptz NULL`, `conflicts_with_requirement_id uuid NULL` (`SET NULL` -> `requirements(id)`), `conflict_kind text NULL`, `conflict_note text NULL`
  - Timestamps: `created_at`, `updated_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now())`
- **Unique & Check Constraints:** `requirements_project_id_code_key` `UNIQUE (project_id, code)`; enum checks for `category`, `classification`, `approval_status` (`pending | approved | rejected | needs_revision | superseded`), `priority_band`, `conflict_kind` (`duplicate_candidate | contradiction_candidate`); numeric checks `0..10` on factors & weighted score; `chk_requirements_superseded_lineage`; `chk_requirements_conflict_metadata`; plus `NOT VALID` length checks `chk_requirements_title_nonempty` (`1..200`) and `chk_requirements_description_nonempty` (`1..4000`).

### 3.6 `public.requirement_evidence` (`17` columns)
- **Columns:** `id uuid DEFAULT gen_random_uuid()`, `requirement_id uuid NOT NULL` (`CASCADE`), `project_id uuid NOT NULL` (`CASCADE`), `owner_id uuid NOT NULL` (`CASCADE`), `source_type text NOT NULL`, `source_label text NOT NULL`, `excerpt text NOT NULL`, `location_hint text NULL`, `confidence_note text NULL`, `created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now())`, `analysis_run_id uuid NULL` (`RESTRICT`), `analysis_run_source_id uuid NULL` (`RESTRICT`), `source_temp_key text NULL`, `project_source_id uuid NULL`, `clarification_response_id uuid NULL` (`RESTRICT` -> `clarification_responses(id)`), `start_offset integer NULL`, `end_offset integer NULL`.
- **Composite Provenance FKs:** `fk_requirement_evidence_authoritative_run_slot` -> `analysis_run_sources(id, analysis_run_id, source_temp_key, project_id, owner_id, source_type, source_label)` **`RESTRICT`**; `fk_requirement_evidence_project_source_owned` -> `project_sources(id, project_id, owner_id)` **`RESTRICT`**.
- **Check Constraints:** `chk_requirement_evidence_ai_provenance_all_or_none`, `chk_requirement_evidence_clarification_provenance`, `chk_requirement_evidence_offsets`, `requirement_evidence_source_type_check`, plus `NOT VALID` checks `chk_requirement_evidence_clarification_requires_response`, `chk_requirement_evidence_excerpt_nonempty` (`1..2000`), `chk_requirement_evidence_source_label_nonempty` (`1..160`).

### 3.7 `public.missing_information` (`15` columns)
- **Columns:** `id uuid DEFAULT gen_random_uuid()`, `project_id uuid NOT NULL` (`CASCADE`), `owner_id uuid NOT NULL` (`CASCADE`), `title text NOT NULL`, `description text NOT NULL`, `impact_summary text NOT NULL`, `severity text NOT NULL`, `status text NOT NULL DEFAULT 'open'::text`, `related_requirement_ids uuid[] NOT NULL DEFAULT '{}'::uuid[]`, `created_at`, `updated_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now())`, `analysis_run_id uuid NULL` (`RESTRICT`), `suggested_question text NULL`, `resolution_note text NULL`, `resolved_at timestamptz NULL`.
- **Checks:** `missing_information_severity_check` (`low | medium | high | critical`), `missing_information_status_check` (`open | clarification_requested | resolved | dismissed`).

### 3.8 `public.missing_information_requirements` (`5` columns)
- **Columns:** `missing_info_id uuid NOT NULL` (`CASCADE` -> `missing_information`), `requirement_id uuid NOT NULL` (`CASCADE` -> `requirements`), `project_id uuid NOT NULL` (`CASCADE`), `owner_id uuid NOT NULL` (`CASCADE`), `created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now())`.
- **PK:** `(missing_info_id, requirement_id)`.

### 3.9 `public.clarification_questions` (`13` columns)
- **Columns:** `id uuid DEFAULT gen_random_uuid()`, `project_id uuid NOT NULL` (`CASCADE`), `owner_id uuid NOT NULL` (`CASCADE`), `missing_info_id uuid NULL` (`SET NULL` -> `missing_information`), `requirement_id uuid NULL` (`SET NULL` -> `requirements`), `question text NOT NULL`, `context text NOT NULL DEFAULT ''::text`, `recipient_role text NULL`, `status text NOT NULL DEFAULT 'draft'::text`, `created_at`, `updated_at`, `analysis_run_id uuid NULL` (`RESTRICT` -> `analysis_runs`), `associated_requirement_ids uuid[] NOT NULL DEFAULT '{}'::uuid[]`.
- **Checks:** `clarification_questions_status_check` (`draft | sent | answered_pending_review | accepted | rejected`).

### 3.10 `public.clarification_responses` (`12` columns)
- **Columns:** `id uuid DEFAULT gen_random_uuid()`, `question_id uuid NOT NULL` (`CASCADE` -> `clarification_questions`), `project_id uuid NOT NULL` (`CASCADE`), `owner_id uuid NOT NULL` (`CASCADE`), `responder_name text NULL`, `response_text text NOT NULL`, `submitted_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now())`, `review_status text NOT NULL DEFAULT 'pending_review'::text`, `reviewed_by uuid NULL` (`SET NULL` -> `auth.users`), `reviewed_at timestamptz NULL`, `review_notes text NULL`, `evidence_target_requirement_ids uuid[] NOT NULL DEFAULT '{}'::uuid[]`.
- **Checks:** `clarification_responses_review_status_check` (`pending_review | approved | rejected | needs_followup`), `chk_clarification_responses_targets_require_approved`, `chk_clarification_responses_text_nonempty` (`1..5000`, `NOT VALID`).

### 3.11 `public.requirement_briefs` (`12` columns)
- **Columns:** `id uuid DEFAULT gen_random_uuid()`, `project_id uuid NOT NULL` (`CASCADE`), `owner_id uuid NOT NULL` (`CASCADE`), `version integer NOT NULL DEFAULT 1`, `status text NOT NULL DEFAULT 'draft'::text`, `title text NOT NULL`, `summary text NOT NULL DEFAULT ''::text`, `sections jsonb NOT NULL DEFAULT '[]'::jsonb`, `approved_requirement_ids uuid[] NOT NULL DEFAULT '{}'::uuid[]`, `unresolved_missing_info_ids uuid[] NOT NULL DEFAULT '{}'::uuid[]`, `generated_at`, `updated_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now())`.
- **Unique & Checks:** `uq_requirement_briefs_project_version` `UNIQUE (project_id, version)`; `requirement_briefs_version_check` (`version >= 1`), `requirement_briefs_status_check` (`draft | ready_for_review | finalized`).

### 3.12 `public.checklist_tasks` (`14` columns)
- **Columns:** `id uuid DEFAULT gen_random_uuid()`, `project_id uuid NOT NULL` (`CASCADE`), `requirement_id uuid NOT NULL` (`CASCADE` -> `requirements`), `owner_id uuid NOT NULL` (`CASCADE`), `title text NOT NULL`, `description text NOT NULL DEFAULT ''::text`, `status text NOT NULL DEFAULT 'todo'::text`, `priority text NOT NULL DEFAULT 'medium'::text`, `importance_score numeric(4,2) NOT NULL`, `assignee_name text NULL`, `due_date date NULL`, `creation_mode text NOT NULL DEFAULT 'manual'::text` (`000011`), `created_at`, `updated_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now())`.
- **Checks:** `status` (`todo | in_progress | blocked | done`), `priority` (`low | medium | high | critical`), `importance_score` (`0..10`), `creation_mode` (`manual | generated`).
- **Unique Index:** `uq_checklist_tasks_generated_per_requirement` (`UNIQUE (project_id, requirement_id) WHERE creation_mode = 'generated'`, `000011`).

### 3.13 `public.readiness_assessments` (`9` columns)
- **Columns:** `id uuid DEFAULT gen_random_uuid()`, `project_id uuid NOT NULL` (`CASCADE`), `owner_id uuid NOT NULL` (`CASCADE`), `score numeric(5,2) NOT NULL`, `status text NOT NULL`, `is_brief_ready boolean NOT NULL DEFAULT false`, `reasons jsonb NOT NULL DEFAULT '[]'::jsonb`, `assessed_at timestamptz NOT NULL DEFAULT timezone('utc'::text, now())`, `metrics jsonb NOT NULL DEFAULT '{}'::jsonb`.
- **Checks:** `readiness_assessments_score_check` (`0..100`), `readiness_assessments_status_check` (`not_ready | needs_clarification | partially_ready | ready`).

---

## 4. RPC & Database Function Inventory (`24` Functions in `public`)

Live inspection confirms `24` functions exist in `public`, all owned by `postgres`, all configured with `SET search_path = ""`, and **zero** functions contain `pg_catalog.greatest` or `pg_catalog.least`.

### 4.1 Client-Callable `SECURITY DEFINER` RPCs (`16` functions — `EXECUTE` granted only to `authenticated`)

| Function | Exact Parameters & Defaults | Return Type | Volatility | `PUBLIC`/`anon`/`service_role` `EXECUTE` |
| :--- | :--- | :--- | :---: | :---: |
| `create_project_source` | `(p_project_id uuid, p_source_type text, p_source_label text, p_raw_text text)` | `jsonb` | `v` | `false` (`000009`) |
| `update_project_source` | `(p_source_id uuid, p_source_type text DEFAULT NULL::text, p_source_label text DEFAULT NULL::text, p_raw_text text DEFAULT NULL::text)` | `project_sources` | `v` | `false` (`000009`) |
| `claim_analysis_run` | `(p_project_id uuid, p_idempotency_key text, p_request_hash text, p_reanalysis_mode text DEFAULT 'append'::text, p_model_name text DEFAULT ''::text, p_prompt_versions jsonb DEFAULT '{}'::jsonb, p_sources jsonb DEFAULT '[]'::jsonb, p_lease_seconds integer DEFAULT 300)` | `jsonb` | `v` | `false` |
| `renew_analysis_run_lease` | `(p_run_id uuid, p_claim_token uuid, p_attempt_number integer, p_extend_seconds integer DEFAULT 120)` | `timestamptz` | `v` | `false` |
| `complete_analysis_run_persistence` | `(p_run_id uuid, p_claim_token uuid, p_attempt_number integer, p_analysis_summary text, p_requirements jsonb, p_missing_decisions jsonb DEFAULT '[]'::jsonb, p_clarification_questions jsonb DEFAULT '[]'::jsonb)` | `jsonb` | `v` | `false` |
| `fail_analysis_run` | `(p_run_id uuid, p_claim_token uuid, p_attempt_number integer, p_error_code text, p_error_message text)` | `boolean` | `v` | `false` |
| `review_requirement_approval` | `(p_requirement_id uuid, p_approval_status text, p_reviewer_notes text DEFAULT NULL::text, p_clear_notes boolean DEFAULT false)` | `requirements` | `v` | `false` |
| `create_requirement_with_evidence` | `(p_project_id uuid, p_title text, p_description text, p_category text, p_classification text, p_scope_impact numeric, p_time_cost_impact numeric, p_dependency_impact numeric, p_urgency numeric, p_weighted_importance_score numeric, p_priority_band text, p_importance_rationale text DEFAULT NULL::text, p_factor_rationales jsonb DEFAULT NULL::jsonb, p_ambiguity_notes text DEFAULT NULL::text, p_evidence jsonb DEFAULT '[]'::jsonb)` | `requirements` | `v` | `false` |
| `update_requirement_details` | `(p_requirement_id uuid, p_title text DEFAULT NULL::text, p_description text DEFAULT NULL::text, p_category text DEFAULT NULL::text, p_classification text DEFAULT NULL::text, p_scope_impact numeric DEFAULT NULL::numeric, p_time_cost_impact numeric DEFAULT NULL::numeric, p_dependency_impact numeric DEFAULT NULL::numeric, p_urgency numeric DEFAULT NULL::numeric, p_weighted_importance_score numeric DEFAULT NULL::numeric, p_priority_band text DEFAULT NULL::text, p_importance_rationale text DEFAULT NULL::text, p_factor_rationales jsonb DEFAULT NULL::jsonb, p_ambiguity_notes text DEFAULT NULL::text)` | `requirements` | `v` | `false` |
| `add_client_instruction_evidence` | `(p_requirement_id uuid, p_source_type text, p_source_label text, p_excerpt text, p_location_hint text DEFAULT NULL::text, p_confidence_note text DEFAULT NULL::text)` | `requirement_evidence` | `v` | `false` |
| `review_clarification_response_atomic` | `(p_response_id uuid, p_review_status text, p_review_notes text DEFAULT NULL::text, p_evidence_target_requirement_ids uuid[] DEFAULT '{}'::uuid[])` | `jsonb` | `v` | `false` |
| `compute_project_readiness_metrics` | `(p_project_id uuid)` | `jsonb` | `s` | `false` |
| `record_readiness_assessment` | `(p_project_id uuid, p_score numeric, p_status text, p_is_brief_ready boolean, p_metrics jsonb, p_reasons jsonb, p_assessed_at timestamptz DEFAULT timezone('utc'::text, now()))` | `readiness_assessments` | `v` | `false` |
| `create_requirement_brief_version` | `(p_project_id uuid, p_title text, p_summary text, p_sections jsonb, p_approved_requirement_ids uuid[], p_unresolved_missing_info_ids uuid[] DEFAULT '{}'::uuid[], p_status text DEFAULT 'draft'::text)` | `requirement_briefs` | `v` | `false` |
| `update_requirement_brief_section` | `(p_brief_id uuid, p_section_id text, p_title text DEFAULT NULL::text, p_content text DEFAULT NULL::text, p_status text DEFAULT NULL::text)` | `requirement_briefs` | `v` | `false` (`000010`) |
| `generate_checklist_tasks_from_approved` | `(p_project_id uuid)` | `jsonb` | `v` | `false` (`000011`) |

### 4.2 Internal Workflow & Trigger Functions (`8` functions — Zero `EXECUTE` for `PUBLIC`, `anon`, `authenticated`, `service_role`)

| Function | Return Type | `SECURITY DEFINER` | Owner / `search_path` | ACL (`raw_acl`) |
| :--- | :--- | :---: | :--- | :--- |
| `supersede_pending_requirements(p_project_id uuid, p_superseded_by_run_id uuid)` | `uuid[]` | `true` | `postgres` / `search_path=""` | `[postgres=X/postgres]` |
| `set_updated_at()` | `trigger` | `false` | `postgres` / `search_path=""` | `[postgres=X/postgres]` |
| `enforce_checklist_requirement_approved()` | `trigger` | `false` | `postgres` / `search_path=""` | `[postgres=X/postgres]` |
| `enforce_clarification_question_associations()` | `trigger` | `false` | `postgres` / `search_path=""` | `[postgres=X/postgres]` |
| `enforce_clarification_response_lifecycle()` | `trigger` | `false` | `postgres` / `search_path=""` | `[postgres=X/postgres]` |
| `enforce_finalized_brief_immutability()` | `trigger` | `false` | `postgres` / `search_path=""` | `[postgres=X/postgres]` |
| `enforce_requirement_evidence_provenance()` | `trigger` | `false` | `postgres` / `search_path=""` | `[postgres=X/postgres]` |
| `enforce_requirement_lifecycle_invariants()` | `trigger` | `false` | `postgres` / `search_path=""` | `[postgres=X/postgres]` |

---

## 5. RLS & Privilege Matrix

### 5.1 Schema `public` & Role Attributes

- **`public` schema ACL (`raw_acl`):** `pg_database_owner=UC/pg_database_owner`, `postgres=U/pg_database_owner`, `authenticated=U/pg_database_owner`.
  - `authenticated`: `USAGE = true`, `CREATE = false`
  - `PUBLIC`, `anon`, `service_role`: `USAGE = false`, `CREATE = false`
- **Role `rolbypassrls` status (`pg_roles`):**
  - `postgres`: `rolbypassrls = true` (`rolcanlogin = true`, `rolcreatedb = true`, `rolcreaterole = true`, `rolsuper = false`)
  - `service_role`: `rolbypassrls = true` (role-level attribute retained by Supabase managed role; practically blocked from PostgREST `public.*` access because `000007` revoked schema/table/function privileges)
  - `anon`, `authenticated`, `authenticator`: `rolbypassrls = false`

### 5.2 Table Privilege & RLS Policy Summary (`13` Tables)

`PUBLIC`, `anon`, and `service_role` have **`false` on every `SELECT / INSERT / UPDATE / DELETE` privilege** across all `13` tables (`public_any = false` everywhere). Every policy targets `{authenticated}` (`PERMISSIVE`) and scopes rows to `auth.uid() = owner_id`.

| Table | RLS Enabled / Forced | `authenticated` Table Privileges | Live RLS Policies (`25` total) |
| :--- | :---: | :--- | :--- |
| `projects` | `true / false` | `SELECT, INSERT, UPDATE` *(no `DELETE`)* | `SELECT`, `INSERT`, `UPDATE` (`auth.uid() = owner_id`) |
| `missing_information` | `true / false` | `SELECT, INSERT, UPDATE, DELETE` | `SELECT`, `INSERT` (owned project check), `UPDATE` (owned project check), `DELETE` |
| `missing_information_requirements` | `true / false` | `SELECT, INSERT, DELETE` *(no `UPDATE`)* | `SELECT`, `INSERT` (owned parent checks), `DELETE` |
| `clarification_questions` | `true / false` | `SELECT, INSERT, UPDATE, DELETE` | `SELECT`, `INSERT` (owned project/missing_info/req checks), `UPDATE`, `DELETE` |
| `clarification_responses` | `true / false` | `SELECT, INSERT` *(no `UPDATE`, `DELETE`)* | `SELECT`; `INSERT` requires `review_status = 'pending_review'`, null review fields, empty `evidence_target_requirement_ids`, and owned question |
| `checklist_tasks` | `true / false` | `SELECT, INSERT, UPDATE, DELETE` | `SELECT`, `INSERT` (owned req check), `UPDATE` (owned req check), `DELETE` |
| `project_sources` | `true / false` | `SELECT` only | `SELECT` (`auth.uid() = owner_id`) |
| `analysis_runs` | `true / false` | `SELECT` only | `SELECT` (`auth.uid() = owner_id`) |
| `analysis_run_sources` | `true / false` | `SELECT` only | `SELECT` (`auth.uid() = owner_id`) |
| `requirements` | `true / false` | `SELECT` only | `SELECT` (`auth.uid() = owner_id`) |
| `requirement_evidence` | `true / false` | `SELECT` only | `SELECT` (`auth.uid() = owner_id`) |
| `requirement_briefs` | `true / false` | `SELECT` only | `SELECT` (`auth.uid() = owner_id`) |
| `readiness_assessments` | `true / false` | `SELECT` only | `SELECT` (`auth.uid() = owner_id`) |

---

## 6. Trigger & Index Inventory

### 6.1 Active Triggers (`14` Triggers Across `public`, All Enabled `O`)

- **`set_updated_at()` `BEFORE UPDATE` triggers (`8`):** `trg_analysis_runs_updated_at`, `trg_checklist_tasks_updated_at`, `trg_clarification_questions_updated_at`, `trg_missing_info_updated_at`, `trg_project_sources_updated_at`, `trg_projects_updated_at`, `trg_requirement_briefs_updated_at`, `trg_requirements_updated_at`.
- **Invariant / Security Triggers (`6`):**
  - `checklist_tasks.trg_checklist_tasks_require_approved` (`BEFORE INSERT OR UPDATE OF requirement_id, project_id, owner_id`) -> `enforce_checklist_requirement_approved()`
  - `clarification_questions.trg_clarification_questions_associations` (`BEFORE INSERT OR UPDATE`) -> `enforce_clarification_question_associations()`
  - `clarification_responses.trg_clarification_responses_lifecycle` (`BEFORE INSERT OR UPDATE`) -> `enforce_clarification_response_lifecycle()`
  - `requirement_briefs.trg_requirement_briefs_finalized_immutable` (`BEFORE UPDATE`) -> `enforce_finalized_brief_immutability()` (`000010`, `P4.8.1`)
  - `requirement_evidence.trg_requirement_evidence_provenance` (`BEFORE INSERT OR UPDATE`) -> `enforce_requirement_evidence_provenance()`
  - `requirements.trg_requirements_lifecycle_invariants` (`BEFORE INSERT OR UPDATE`) -> `enforce_requirement_lifecycle_invariants()`

### 6.2 Indexes (`70` Indexes Total, All `btree`)

- `analysis_run_sources` (`9`): PK `id`, `uq_analysis_run_sources_authoritative_provenance`, `uq_analysis_run_sources_evidence_composite`, `uq_analysis_run_sources_run_order`, `uq_analysis_run_sources_run_temp_key`, unique functional index `uq_analysis_run_sources_type_label (analysis_run_id, source_type, lower(btrim(source_label)))`, plus `owner_id`, `project_id`, `project_source_id`.
- `analysis_runs` (`5`): PK `id`, `uq_analysis_runs_project_owner_idempotency`, `(project_id, created_at DESC)`, `owner_id`, partial `idx_analysis_runs_running_lease` (`WHERE status = 'running'`).
- `checklist_tasks` (`6`): PK `id`, `uq_checklist_tasks_generated_per_requirement (project_id, requirement_id) WHERE creation_mode = 'generated'` (`000011`), `owner_id`, `project_id`, `requirement_id`, `idx_checklist_tasks_project_status_importance (project_id, status, importance_score DESC)`.
- `clarification_questions` (`6`): PK `id`, `owner_id`, `project_id`, plus partial indexes on `analysis_run_id`, `missing_info_id`, `requirement_id` (`WHERE ... IS NOT NULL`).
- `clarification_responses` (`4`): PK `id`, `owner_id`, `question_id`, `idx_clarification_responses_project_review (project_id, review_status)`.
- `missing_information` (`4`): PK `id`, `owner_id`, `project_id`, partial `idx_missing_info_analysis_run_id`.
- `missing_information_requirements` (`4`): PK `(missing_info_id, requirement_id)`, `owner_id`, `project_id`, `requirement_id`.
- `project_sources` (`5`): PK `id`, `uq_project_sources_composite_ownership`, `uq_project_sources_dedup`, `owner_id`, `(project_id, created_at DESC)`.
- `projects` (`3`): PK `id`, `owner_id`, `(owner_id, status)`.
- `readiness_assessments` (`4`): PK `id`, `owner_id`, `project_id`, `(project_id, assessed_at DESC)`.
- `requirement_briefs` (`4`): PK `id`, `uq_requirement_briefs_project_version`, `owner_id`, `project_id`.
- `requirement_evidence` (`8`): PK `id`, partial unique `uq_requirement_evidence_clarification_target (clarification_response_id, requirement_id) WHERE clarification_response_id IS NOT NULL`, `owner_id`, `project_id`, `requirement_id`, plus partial indexes on `analysis_run_id`, `analysis_run_source_id`, `clarification_response_id`.
- `requirements` (`9`): PK `id`, `requirements_project_id_code_key`, `owner_id`, `project_id`, `idx_requirements_project_approval`, partial `idx_requirements_active_denominator` (`WHERE approval_status <> ALL (ARRAY['rejected', 'superseded'])`), plus partial indexes on `analysis_run_id`, `superseded_by_run_id`, `conflicts_with_requirement_id`.

---

## 7. Application-to-Database Compatibility Findings

### 7.1 `src/types/database.ts` Catalog Parity (Pending `000009` Type Generation / Update)

Baseline comparison against migrations `000001`–`000008` in [`src/types/database.ts`](../../src/types/database.ts) confirms:
- **Tables & Columns:** All `13` tables and all `178` columns match 1:1 with `missing_in_ts = []` and `extra_in_ts = []`.
- **Nullability & `Insert` Optionality:** `0` mismatches across all `13` `Row` and `Insert` definitions.
- **RPC Names, Parameter Names, Defaults & Return Types:** All `13` pre-`000009` client RPCs match live `pg_proc`. Following `P4.2.6` deployment of Migration `000009`, `create_project_source` and `update_project_source` exist live on `ubgompdlvsubvhatafao` and will be added to `Database["public"]["Functions"]` when `SupabaseProjectService` replaces its `501` source-write placeholders. Trigger functions (`6`) and `supersede_pending_requirements()` (`1`) remain excluded from `Database["public"]["Functions"]`.

### 7.2 Application Contract & Phase 4 Integration Status

1. **Implemented (`P4.1`–`P4.2`) vs Pending (`P4.3+` & `501` RPC integration):**
   - `SupabaseProjectService` (`src/services/project.service.ts`) implements Supabase SSR `projects` CRUD (`create`, `listProjectsPaginated`, `getProjectById`, `getProjectDetail`, `updateProject` with archive-only transitions) and `listProjectSources` (`SELECT` under RLS). `POST` and `PATCH` on `/api/projects/[projectId]/sources` and all downstream domains (`analysis`, `requirements`, `clarifications`, `brief`, `tasks`, `readiness`) still halt at `501 NOT_IMPLEMENTED` until their RPCs/workflows are wired cleanly.
2. **`createSupabaseAdminClient()` incompatibility by design:**
   - [`src/lib/supabase/server.ts`](../../src/lib/supabase/server.ts) still exports `createSupabaseAdminClient()` (`SUPABASE_SERVICE_ROLE_KEY`), which receives `42501 permission denied for schema public` on all `public.*` tables and RPCs under `000007`. Currently it has `0` callers in `src/`; Phase 4 services must exclusively use `createSupabaseServerClient()`.
3. **`createRequirementInputSchema` vs `create_requirement_with_evidence()` RPC:**
   - [`createRequirementInputSchema`](../../src/lib/validation/requirement.ts) accepts client-supplied `code` and optional `evidence`, whereas `authenticated` cannot `INSERT` directly into `requirements` (`42501`) and `create_requirement_with_evidence()` generates `REQ-###` server-side while also accepting optional `p_factor_rationales` and `p_ambiguity_notes` not present on `createRequirementInputSchema`.
4. **`requirementApprovalActionSchema` vs `review_requirement_approval()` RPC:**
   - [`requirementApprovalActionSchema`](../../src/lib/validation/requirement.ts) sends `{ requirementId, approvalStatus, reviewerNotes? }` without `p_clear_notes boolean`. The Phase 4 requirement service must set `p_clear_notes: input.reviewerNotes === null` explicitly.
5. **`generateBriefInputSchema` / `updateBriefSectionInputSchema` vs Brief RPCs:**
   - [`generateBriefInputSchema`](../../src/lib/validation/brief.ts) defines `includeUnresolvedBlockers`, which [`src/app/api/brief/route.ts`](../../src/app/api/brief/route.ts) does not forward to `briefService.generateBrief(ctx, projectId, title?)`.
   - [`updateBriefSectionInputSchema`](../../src/lib/validation/brief.ts) omits brief `status`, whereas `update_requirement_brief_section` accepts optional `p_status` (default `NULL` preserves current status).
6. **`createChecklistTaskInputSchema` vs `public.checklist_tasks`:**
   - [`createChecklistTaskInputSchema`](../../src/lib/validation/checklist.ts) omits `importanceScore`, whereas `checklist_tasks.importance_score` is `NOT NULL` (`numeric(4,2)`) with no SQL default, and `dueDate` uses `.max(40)` rather than strict `YYYY-MM-DD` date syntax for PostgreSQL `date`. Phase 4 must resolve `importance_score` from the parent approved requirement (`weighted_importance_score`).
7. **Domain hydration joins required by `src/types/domain.ts`:**
   - `MissingInformation.clarificationQuestionId` must be hydrated from `clarification_questions.missing_info_id` (`public.missing_information` has no such column).
   - `Requirement.evidence` and `Requirement.clarificationIds` come from child/related tables (`requirement_evidence`, `clarification_questions`).
8. **Legacy columns retained for migration compatibility:**
   - `projects.raw_input_text`, `projects.readiness_score`, `missing_information.related_requirement_ids`, `clarification_questions.requirement_id`, `clarification_questions.missing_info_id`, `requirement_evidence.start_offset`, and `requirement_evidence.end_offset`.
   - Note also `projects` has `UPDATE` granted to `authenticated` without a SQL trigger preventing direct mutation of `projects.status` or `projects.readiness_score`; lifecycle validity relies on application domain logic and route validation.
9. **`projects.Relationships` typing:**
   - In [`src/types/database.ts`](../../src/types/database.ts), `projects.Relationships` uses `TableRelationship[]` instead of explicit tuple literals, though foreign keys pointing into `projects` are typed on child tables.

---

## 8. Known Limitations & Unresolved Discrepancies

1. **Residual Phase 3.3.3 Test Fixture (`29` rows):** `2` archived synthetic test projects, `2` `@example.test` auth users, and `25` child test records remain in `ubgompdlvsubvhatafao` awaiting approved Phase 3.3.4 dependency-ordered cleanup.
2. **Six `NOT VALID` CHECK constraints:** Six string-length / clarification-provenance CHECK constraints (added in `000003`/`000006`) remain marked `NOT VALID` in `pg_constraint` (all future writes are still checked, though pre-existing legacy rows are not re-validated unless `VALIDATE CONSTRAINT` runs later).
3. **`relforcerowsecurity = false`:** RLS is enabled on all `13` tables without `FORCE ROW LEVEL SECURITY`; `postgres` (`postgres`-owned `SECURITY DEFINER` RPCs) intentionally enforces ownership explicitly in PL/pgSQL.
4. **PostgreSQL `numeric` JSON coercion note:** `numeric(4,2)` and `numeric(5,2)` columns map to TypeScript `number` in `src/types/database.ts` and should be tested cleanly through PostgREST during Phase 4 integration.

---

## 9. Verification Commands & Inspection Methodology

All database observations were gathered read-only against `ubgompdlvsubvhatafao` without printing secrets or altering database/repository files:
- Project & migration verification: `supabase projects list`, `supabase migration list --remote`, and `supabase db query --remote --read-only -o json "SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY version;"`
- Schema & catalog inspection: read-only SQL queries via `supabase db query --remote --read-only -o json` reading `pg_class`, `pg_namespace`, `pg_attribute`, `information_schema.columns`, `pg_constraint`, `pg_index`, `pg_trigger`, `pg_proc`, `pg_policies`, `pg_roles`, and `aclexplode(...)`.
- Migration checksum check: `shasum -a 256 supabase/migrations/*.sql`
- Application compatibility check: inspected [`src/types/database.ts`](../../src/types/database.ts), [`src/types/domain.ts`](../../src/types/domain.ts), [`src/types/enums.ts`](../../src/types/enums.ts), `src/lib/validation/*.ts`, `src/services/**/*.ts`, `src/app/api/**/route.ts`, and `src/lib/scoring/readiness.ts`.

---

## 10. Migration `000009` Deployment & Live Verification Log (`P4.2.6`, `2026-12-07`)

### 10.1 Deployment Result
- **Target Project Verified:** `Brief Ready Development` (`ref = ubgompdlvsubvhatafao`, region `ap-northeast-2`, PostgreSQL `17.12.0.002`).
- **Command Executed:** `supabase db push --remote=ubgompdlvsubvhatafao --yes` (preceded by `--dry-run` confirming `20261207000009_project_source_write_rpcs.sql` was the sole pending migration).
- **Result:** Exited `0`; `supabase migration list --remote` confirms all `10` migrations (`20261205000001`–`20261207000009`) match remote applied state (`0` pending).

### 10.2 Live Catalog, Privilege & Runtime Checks Verified (`2026-12-07`)
- **`public.create_project_source` & `public.update_project_source`:** Present in schema `public` with exact reviewed signatures, owned by `postgres`, `prosecdef = true`, `proconfig = ["search_path=\"\""]`, `raw_acl = ["postgres=X/postgres", "authenticated=X/postgres"]`; `EXECUTE` = `true` for `authenticated` and `false` for `public`, `anon`, and `service_role`.
- **`public.project_sources` Privileges & Policies:** `authenticated` retains `SELECT` only (`INSERT`/`UPDATE`/`DELETE` = `false`); `public`, `anon`, and `service_role` remain `false` across all privileges; RLS policy `"Users can view their own project sources"` (`SELECT`, `{authenticated}`) unchanged. Total `public` catalog counts: `13` tables, `22` functions, `13` triggers, `118` constraints (`27` policies in `public`).
- **PG 17 Canonical Trim Check:** `c_trim_chars` length `= 25`; vertical tab (`\u000b`), BOM (`\ufeff`), NBSP (`\u00a0`), Unicode spaces/line-separators, tabs, spaces, LF, and CRLF stripped from boundaries while preserving `'v'` and internal `\r\n\t  ` (`"val1\r\n\t  line2"`); whitespace-only empties to `""`; MD5 hash matches trimmed baseline.

### 10.3 Live Behavioral & Concurrency Tests Passed (`9/9` Suites, Isolated `p426_*@example.test` Users)
1. **ACLs (`anon` & `service_role`):** Blocked on `project_sources` table queries and both `000009` RPCs.
2. **Direct DML Blocking (`authenticated`):** Direct `INSERT`/`UPDATE`/`DELETE` on `project_sources` failed with SQLSTATE `42501`.
3. **Creation Validation & Ownership Isolation:** Valid creation returned `{ replayed: false, source }` matching stored row; invalid type (`'clarification'`), blank/tab/BOM/`>140` labels, `<20` trimmed text, `>50,000` text, and whitespace-only texts raised `[VALIDATION_ERROR]`; archived project rejected `[CONFLICT]`; cross-user access raised `P0002 [NOT_FOUND]` with zero `SELECT` disclosure.
4. **Normalization & Deduplication Variants:** Space-, tab-, LF/CRLF-, and Unicode/BOM-padded variants resolved identically (`rawText === CORE_BODY`, `replayed: true`, same UUID); `50,000` trimmed chars with outer whitespace accepted cleanly.
5. **10-Source Cap & Replay at Capacity:** `10` distinct sources admitted, replay of source #1 at `10/10` succeeded (`replayed: true`), and `11`th distinct source failed `[UNPROCESSABLE_ENTITY]`.
6. **180,000-Char Limit & Update Subtraction:** `4 × 45,000` accepted (`180,000`), `5`th source failed `[UNPROCESSABLE_ENTITY]`, updating chunk #1 within `(others + new) <= 180,000` succeeded, and `45,001` failed `[UNPROCESSABLE_ENTITY]`.
7. **Provenance & Hash Parity with `claim_analysis_run()`:** `claim_analysis_run()` (with omitted `contentHash`) reused `create_project_source`'s exact `project_sources.id` (`1` row total); `update_project_source` rejected edits with `[CONFLICT]` both immediately after `claim_analysis_run()` (`analysis_run_sources` link) and after `complete_analysis_run_persistence()` (adding `requirement_evidence` link).
8. **Updates, Collisions & Archive Lockout:** Partial label/rawText updates, self-same updates, duplicate-tuple collisions (`[CONFLICT]`), and post-archive updates (`[CONFLICT]`) all passed.
9. **True Concurrency Races (`Promise.all` over HTTP/PostgREST):**
   - Count race (`8` seeded + `6` concurrent creates): `2` succeeded, `4` `[UNPROCESSABLE_ENTITY]`.
   - Dedup race (`5` identical concurrent creates): `1` `replayed: false`, `4` `replayed: true`, zero `23505` errors.
   - Char race (`135,000` seeded + `3 × 30,000` concurrent creates): `1` succeeded, `2` `[UNPROCESSABLE_ENTITY]`.
   - `claim_analysis_run()` vs `update_project_source()` (`3` parallel race trials): `2` `claim`-first (`update` aborted `[CONFLICT]`), `1` `update`-first (committed safely before `claim`), zero `40P01` deadlocks.
- **Scoped Cleanup & Retention Check:** All `4` temporary `p426_*@example.test` users (from incomplete + passing runs) and their child test rows were deleted in reverse FK dependency order, and post-cleanup inspection confirmed exact retained Phase 3.3.3 synthetic baseline counts (`auth.users=2`, `projects=2`, `project_sources=2`, `analysis_runs=3`, `analysis_run_sources=3`, `requirements=6`, `requirement_evidence=6`, `requirement_briefs=1`, `readiness_assessments=1`, `clarification_questions=1`, `clarification_responses=2`).

### 10.4 Deviations from Initial Design Review (`migration-000009-review.md`) & Remaining Pending Work
- **Implementation Deviations (Improvements Applied Prior to Push):** Used exact filename `20261207000009_project_source_write_rpcs.sql`; qualified `pg_catalog.count`, `pg_catalog.sum`, and `pg_catalog.jsonb_build_object` under `SET search_path = ''`; added `owner_id = v_user_id` to `update_project_source`'s duplicate check and `UPDATE ... WHERE`; upgraded single-arg `pg_catalog.btrim(text)` to canonical 25-char `pg_catalog.btrim(..., c_trim_chars)` matching JS `.trim()`.
- **Remaining Pending Work:** Add `create_project_source` / `update_project_source` types to [`src/types/database.ts`](../../src/types/database.ts), replace the `501` placeholders on `POST`/`PATCH /api/projects/[projectId]/sources` (following Conditions 2–3 in [`docs/implementation/migration-000009-independent-review.md`](../implementation/migration-000009-independent-review.md)), update unit/route tests in [`tests/unit/project-service.test.ts`](../../tests/unit/project-service.test.ts), and apply follow-up direct-RPC hardening to `claim_analysis_run()` (`000008`) in a separate future migration prior to/with `P4.4`.

---

## 11. Migration `000010` Deployment & Live Verification Log (`P4.8.1`, `2026-12-07`)

- **Command Executed:** `npx supabase db push --remote=ubgompdlvsubvhatafao --yes` (preceded by `--dry-run` confirming `20261207000010_enforce_finalized_brief_immutability.sql` was the sole pending migration).
- **Catalog State Confirmed Live:**
  - `supabase_migrations.schema_migrations` records `20261207000010` (`enforce_finalized_brief_immutability`).
  - `public.requirement_briefs` retains `relrowsecurity = true`, `relacl = {postgres=arwdDxtm/postgres, authenticated=r/postgres}`, and two triggers (`trg_requirement_briefs_finalized_immutable` calling `enforce_finalized_brief_immutability()` with `acl = {postgres=X/postgres}`, plus `trg_requirement_briefs_updated_at`).
  - `public.update_requirement_brief_section(uuid, text, text, text, text)` preserves `prosecdef = true`, `search_path=""`, and `acl = {postgres=X/postgres, authenticated=X/postgres}`.
- **Rolled-Back Live Transactional Verification (`10/10` Checks Passed, `0` Leftover Rows):** Executed inside `BEGIN; ... ROLLBACK;` on `ubgompdlvsubvhatafao` switching `SET LOCAL ROLE authenticated` with `request.jwt.claims`:
  1. Owner creates `v1` (`draft`) via `create_requirement_brief_version`.
  2. Owner edits `draft` title/content via `update_requirement_brief_section`.
  3. Owner transitions `draft -> ready_for_review` and edits content in `ready_for_review` via `update_requirement_brief_section`.
  4. Cross-user `authenticated` invocation of `update_requirement_brief_section` raises `[NOT_FOUND]`.
  5. Owner transitions `ready_for_review -> finalized`.
  6. Direct `authenticated` RPC edit of title/content on `finalized` brief fails with `[CONFLICT]`.
  7. Direct `authenticated` RPC status revert (`finalized -> draft`) fails with `[CONFLICT]`.
  8. Direct `authenticated` `UPDATE public.requirement_briefs` fails with SQLSTATE `42501`.
  9. Post-finalization `create_requirement_brief_version` creates `v2` (`version = 2`) while preserving `v1` (`status = 'finalized'`, original edited content) intact.
  10. Direct `postgres` `UPDATE public.requirement_briefs` on finalized `v1` is rejected by `trg_requirement_briefs_finalized_immutable` with `[CONFLICT]`. Post-rollback verification confirmed `0` leftover temporary users.

---

## 12. Migration `000011` Deployment & Live Verification Log (`P4.9`)

- **Command Executed:** `npx supabase db push --remote=ubgompdlvsubvhatafao --yes` (preceded by `--dry-run` confirming `20261207000011_checklist_task_generation.sql` was the sole pending migration).
- **Catalog State Confirmed Live:**
  - `public.checklist_tasks.creation_mode` (`text NOT NULL DEFAULT 'manual'`, checked in `('manual', 'generated')`) and partial unique index `uq_checklist_tasks_generated_per_requirement` verified on `ubgompdlvsubvhatafao`.
  - `public.generate_checklist_tasks_from_approved(uuid)` verified live with `prosecdef = true`, `search_path=""`, and `acl = {postgres=X/postgres, authenticated=X/postgres}` (`PUBLIC`, `anon`, `service_role` revoked).
- **Rolled-Back Live Transactional Verification (`7/7` Checks Passed, `0` Leftover Rows):** Executed inside `BEGIN; ... ROLLBACK;` on `ubgompdlvsubvhatafao` switching `SET LOCAL ROLE authenticated` with `request.jwt.claims`:
  1. `generate_checklist_tasks_from_approved()` fails with `[UNPROCESSABLE_ENTITY]` when `0` approved requirements exist.
  2. When a project contains `approved`, `pending`, `rejected`, and `needs_revision` requirements, RPC generates exactly `1` `'generated'` task mapped strictly to the `'approved'` requirement (`skipping` non-approved ones).
  3. Editing the generated task's `title` and `status = 'done'` and re-running `generate_checklist_tasks_from_approved()` returns `{ createdCount: 0, skippedExistingCount: 1 }`, preserves `count = 1`, leaves edits intact, and keeps `requirements.approval_status = 'approved'` untouched.
  4. Manual `authenticated` `INSERT` referencing the same `'approved'` requirement (`creation_mode = 'manual'`) succeeds cleanly alongside the `'generated'` task.
  5. Manual `authenticated` `INSERT` referencing a `'pending'` requirement is rejected by trigger `enforce_checklist_requirement_approved`.
  6. Cross-user `authenticated` invocation of `generate_checklist_tasks_from_approved()` fails with `[NOT_FOUND]`.
  7. Rejecting the originating requirement (`approval_status = 'rejected'`) afterwards preserves both existing tasks (`count = 2`), keeps status updates and `DELETE` working under `authenticated` RLS, and leaves `0` leftover `p49_*` test users post-rollback.

---

## 13. `P4.10` Explainable Readiness Schema Reuse Assessment

- **Zero Schema Migrations Required:** Reuses `public.readiness_assessments` (`score numeric(5,2)`, `status in ('not_ready', 'needs_clarification', 'partially_ready', 'ready')`, `is_brief_ready boolean`, `metrics jsonb`, `reasons jsonb`, `assessed_at timestamptz`, append-only via `SELECT`-only `authenticated` RLS), `public.compute_project_readiness_metrics(p_project_id)`, and `public.record_readiness_assessment(...)`.
- **Application-Level Controls Added in `P4.10`:** `SupabaseReadinessService.assessProject()` enforces `409 CONFLICT` on `archived` projects (not checked in SQL `record_readiness_assessment()`), keeps `GET /api/readiness` non-mutating while comparing timestamps and normalized metrics/status/score for snapshot staleness, keeps `projects.status` distinct from `readiness_assessments.status` (no auto-promotion to `'ready'`), and validates explicit `'ready'` transitions on `PATCH /api/projects/[projectId]` against live readiness evaluation.

---

## 14. `P4.11` Full MVP Live Verification & Release Readiness Audit (`2026-12-08`)

- **Migrations & Schema State Confirmed Live (`ubgompdlvsubvhatafao`):**
  - `npx supabase migration list --remote` confirms all `12` migrations (`20261205000001`–`20261207000011`) applied (`0` pending).
  - Live catalog audit confirms `13/13` `public` tables have `relrowsecurity = true`, zero grants to `PUBLIC`, `anon`, or `service_role`, and `SELECT`-only `authenticated` privileges on protected workflow tables (`project_sources`, `analysis_runs`, `analysis_run_sources`, `requirements`, `requirement_evidence`, `requirement_briefs`, `readiness_assessments`).
  - All `24` `public` functions have `search_path=""`, zero `PUBLIC`/`anon`/`service_role` execute grants, and `16` client-callable `SECURITY DEFINER` RPCs for `authenticated`.
- **Supabase Security & Performance Advisors (`supabase db advisors --remote=ubgompdlvsubvhatafao --level warn`):**
  - **`0` ERRORs**.
  - **WARNs:** `authenticated_security_definer_function_executable: 16` (intentional client RPC boundary), `auth_rls_initplan: 27` (non-blocking RLS planner optimization hint on direct `auth.uid()` calls), and `auth_leaked_password_protection: 1` (recommended to enable in Supabase Auth settings for production).
- **Rolled-Back Live Transactional Invariant Check (`10/10` Passed via `BEGIN; ... ROLLBACK;`):**
  - Verified `service_role` `42501` lockout, direct protected-table `authenticated` write denial (`42501`), `create_project_source` idempotent replay, `claim_analysis_run` + `renew_analysis_run_lease` + wrong claim token `[CONFLICT]`, analyzed source immutability (`[CONFLICT]`), `complete_analysis_run_persistence`, `update_requirement_details` `approved -> pending` reset, `review_clarification_response_atomic` explicit evidence target, `update_requirement_brief_section` + `finalized` trigger `[CONFLICT]`, `generate_checklist_tasks_from_approved` idempotency, `compute_project_readiness_metrics` excluding `rejected` + `record_readiness_assessment` syncing `projects.readiness_score`, and cross-tenant `[NOT_FOUND]` isolation.
- **Playwright End-to-End Live Verification (`W1`–`W10`) & Baseline Preservation:**
  - Executed `npx playwright test` against `next start` backed by live Supabase Cloud (`ubgompdlvsubvhatafao`) and live Google Gemini (`gemini-2.5-flash`), plus failure-injection UI specs (`409` / `502` / `503` / `504`).
  - Post-E2E remote SQL verification confirmed exact baseline preservation: `remaining_p411_users = 0`, `preserved_b33p33_users = 2` (retaining the `29` isolated Phase 3.3.3 synthetic records), `total_users = 18` (`16` pre-existing `p45live_*` + `2` `b33p33_*`), `total_projects = 10`, and `total_tasks = 0`.
