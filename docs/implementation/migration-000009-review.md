# BriefReady — P4.2.1: Design Review for Migration `000009` (`project_sources` RPCs)

- **Review Date:** 2026-12-07
- **Target Database:** Supabase Cloud Development (`ubgompdlvsubvhatafao`, PostgreSQL `17.12.0.002`)
- **Database State Reference:** [`docs/deployment/supabase-development-state.md`](../deployment/supabase-development-state.md)
- **Integration Plan Reference:** [`docs/implementation/phase-4-integration-plan.md`](phase-4-integration-plan.md)
- **Architecture Decisions Reference:** [`docs/implementation/phase-4-architecture-decisions.md`](phase-4-architecture-decisions.md)
- **Status:** Design Review Only — awaiting approval (no migration file created or executed)

---

## 1. Objective & Exact Database Gap Being Solved

Migrations `20261207000006_security_and_transactional_remediation.sql` (lines `33–37`) and `20261207000007_role_grants_and_privilege_hardening.sql` (lines `24, 36, 46, 69–77`) intentionally revoked `INSERT`, `UPDATE`, and `DELETE` on `public.project_sources` from `public`, `anon`, `authenticated`, and `service_role`, leaving `authenticated` with `SELECT` only. Currently, the only database path that inserts into `public.project_sources` is `public.claim_analysis_run(...)` (`20261207000008_fix_analysis_run_greatest_least.sql`), which also starts a leased `'analyzing'` run.

Consequently, standalone client-instruction source creation and editing (`POST` and `PATCH` on `src/app/api/projects/[projectId]/sources/route.ts`, wired in `src/services/project.service.ts`) currently halt cleanly at `501 NOT_IMPLEMENTED`.

Migration `000009` proposes the **smallest safe database addition**: preserve `SELECT`-only direct table privileges on `public.project_sources` while exposing two `SECURITY DEFINER` RPCs — `public.create_project_source` and `public.update_project_source` — executable exclusively by `authenticated`.

---

## 2. Proposed SQL Function Signatures

| Function | Exact Signature & Defaults | Return Type | Volatility | Security |
| :--- | :--- | :--- | :---: | :--- |
| `public.create_project_source` | `(p_project_id uuid, p_source_type text, p_source_label text, p_raw_text text)` | `jsonb` | `VOLATILE` | `SECURITY DEFINER`, `SET search_path = ''`, owner `postgres` |
| `public.update_project_source` | `(p_source_id uuid, p_source_type text DEFAULT NULL, p_source_label text DEFAULT NULL, p_raw_text text DEFAULT NULL)` | `public.project_sources` | `VOLATILE` | `SECURITY DEFINER`, `SET search_path = ''`, owner `postgres` |

### Contract Semantics

1. **`create_project_source` (`jsonb` Idempotent Envelope):**
   - Validates authentication (`auth.uid()`), normalized source type (`transcript | document | email | note`, rejecting `'clarification'`), trimmed `p_source_label` (`1..140` chars matching `claim_analysis_run()` and `PROJECT_SOURCE_LABEL_MAX_LENGTH`), and outer-trimmed `p_raw_text` (`20..50,000` chars matching `claim_analysis_run()` and preserving internal formatting/line breaks).
   - Acquires parent `public.projects` `FOR UPDATE` row lock before checking dedup or project-level capacity limits (`10` sources max, `180,000` aggregate characters max).
   - Computes `content_hash = pg_catalog.md5(v_raw_text)`, matching `claim_analysis_run()` (`000008` line `189`) so pre-saved sources deduplicate seamlessly against future analysis claims.
   - **Idempotent duplicate handling:** Before capacity rejection, checks whether `(project_id, source_type, source_label, content_hash)` already exists in `public.project_sources`. If present, returns immediately with:
     ```json
     { "replayed": true, "source": { ... } }
     ```
     (no duplicate row written, safe even if project is at `10` sources / `180,000` chars). If absent, validates project capacity (`<= 10` sources and `<= 180,000` aggregate chars), inserts the row, and returns `{ "replayed": false, "source": { ... } }`.
2. **`update_project_source` (`public.project_sources` Row):**
   - Validates authentication (`auth.uid()`) and ensures at least one updatable parameter (`p_source_type`, `p_source_label`, `p_raw_text`) is non-null.
   - Looks up parent `project_id`, locks parent `public.projects` row **first** (`FOR UPDATE`), then locks target `public.project_sources` row **second** (`FOR UPDATE`).
   - Rejects `'archived'` projects (`[CONFLICT]`).
   - **Provenance immutability guard:** Rejects any modification if `p_source_id` is already referenced by `public.analysis_run_sources` or `public.requirement_evidence` (`[CONFLICT]`).
   - Re-validates field bounds (`source_type`, `1..140` label, `20..50,000` outer-trimmed `raw_text`), checks `180,000` aggregate character limit across project sources **excluding the current row**, guards against `(project_id, source_type, source_label, content_hash)` collisions against other rows (`[CONFLICT]`), updates `public.project_sources`, and returns the updated `public.project_sources` row.

---

## 3. Complete Proposed SQL Implementation (`20261207000009_project_source_management_rpcs.sql`)

> Note: Not yet written to `supabase/migrations/`. Every identifier adheres to `tests/unit/sql-migrations-audit.test.ts` rules (`SET search_path = ''`, explicit `pg_catalog.` schema qualification on string/hash functions, `greatest`/`least` unqualified SQL expressions if needed, canonical lock order, and `REVOKE ALL FROM PUBLIC, anon, service_role`).

```sql
-- BriefReady Migration 000009 (PROPOSED): Safe Standalone Client-Instruction Source RPCs
-- Preserves SELECT-only direct privileges on public.project_sources while enabling
-- authenticated create_project_source() and update_project_source() under project locks,
-- 10-source / 180,000-char aggregate limits, dedup parity, and provenance immutability.

-- ============================================================================
-- 1. create_project_source(p_project_id, p_source_type, p_source_label, p_raw_text)
-- ============================================================================

create or replace function public.create_project_source(
  p_project_id uuid,
  p_source_type text,
  p_source_label text,
  p_raw_text text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_project public.projects%rowtype;
  v_source_type text;
  v_source_label text;
  v_raw_text text;
  v_char_count integer;
  v_content_hash text;
  v_existing public.project_sources%rowtype;
  v_created public.project_sources%rowtype;
  v_existing_count integer := 0;
  v_existing_chars bigint := 0;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  if p_project_id is null then
    raise exception '[VALIDATION_ERROR] projectId is required.';
  end if;

  v_source_type := pg_catalog.btrim(coalesce(p_source_type, ''));
  if v_source_type not in ('transcript', 'document', 'email', 'note') then
    raise exception '[VALIDATION_ERROR] Source type must be one of transcript, document, email, or note.';
  end if;

  v_source_label := pg_catalog.btrim(coalesce(p_source_label, ''));
  if pg_catalog.char_length(v_source_label) not between 1 and 140 then
    raise exception '[VALIDATION_ERROR] Source label must be between 1 and 140 characters.';
  end if;

  -- Explicit outer whitespace normalization matches claim_analysis_run() while
  -- preserving all internal whitespace, line breaks, and section formatting.
  v_raw_text := pg_catalog.btrim(coalesce(p_raw_text, ''));
  v_char_count := pg_catalog.char_length(v_raw_text);
  if v_char_count < 20 or v_char_count > 50000 then
    raise exception '[VALIDATION_ERROR] Source text must be between 20 and 50000 characters.';
  end if;

  v_content_hash := pg_catalog.md5(v_raw_text);

  -- Canonical lock order: parent projects row FOR UPDATE first
  select p.*
  into v_project
  from public.projects p
  where p.id = p_project_id
    and p.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Requested project was not found.' using errcode = 'P0002';
  end if;

  if v_project.status = 'archived' then
    raise exception '[CONFLICT] Archived projects cannot add new client instruction sources.';
  end if;

  -- Check exact deduplication tuple first under project lock so retries on
  -- an already-full project replay cleanly instead of failing capacity checks.
  select ps.*
  into v_existing
  from public.project_sources ps
  where ps.project_id = p_project_id
    and ps.owner_id = v_user_id
    and ps.source_type = v_source_type
    and ps.source_label = v_source_label
    and ps.content_hash = v_content_hash;

  if found then
    return jsonb_build_object(
      'replayed', true,
      'source', jsonb_build_object(
        'id', v_existing.id,
        'projectId', v_existing.project_id,
        'sourceType', v_existing.source_type,
        'sourceLabel', v_existing.source_label,
        'contentHash', v_existing.content_hash,
        'rawText', v_existing.raw_text,
        'charCount', v_existing.char_count,
        'createdAt', v_existing.created_at,
        'updatedAt', v_existing.updated_at
      )
    );
  end if;

  -- Enforce project-wide source caps atomically under parent FOR UPDATE lock
  select
    count(*)::integer,
    coalesce(sum(ps.char_count), 0)::bigint
  into v_existing_count, v_existing_chars
  from public.project_sources ps
  where ps.project_id = p_project_id
    and ps.owner_id = v_user_id;

  if v_existing_count >= 10 then
    raise exception '[UNPROCESSABLE_ENTITY] Projects may contain at most 10 sources.';
  end if;

  if v_existing_chars + v_char_count > 180000 then
    raise exception '[UNPROCESSABLE_ENTITY] Aggregate source character count exceeds the 180000 character limit.';
  end if;

  insert into public.project_sources (
    project_id,
    owner_id,
    source_type,
    source_label,
    content_hash,
    raw_text,
    char_count
  )
  values (
    p_project_id,
    v_user_id,
    v_source_type,
    v_source_label,
    v_content_hash,
    v_raw_text,
    v_char_count
  )
  returning * into v_created;

  return jsonb_build_object(
    'replayed', false,
    'source', jsonb_build_object(
      'id', v_created.id,
      'projectId', v_created.project_id,
      'sourceType', v_created.source_type,
      'sourceLabel', v_created.source_label,
      'contentHash', v_created.content_hash,
      'rawText', v_created.raw_text,
      'charCount', v_created.char_count,
      'createdAt', v_created.created_at,
      'updatedAt', v_created.updated_at
    )
  );
end;
$$;

-- ============================================================================
-- 2. update_project_source(p_source_id, p_source_type, p_source_label, p_raw_text)
-- ============================================================================

create or replace function public.update_project_source(
  p_source_id uuid,
  p_source_type text default null,
  p_source_label text default null,
  p_raw_text text default null
)
returns public.project_sources
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_project_id uuid;
  v_project public.projects%rowtype;
  v_source public.project_sources%rowtype;
  v_next_type text;
  v_next_label text;
  v_next_text text;
  v_next_char_count integer;
  v_next_hash text;
  v_other_chars bigint := 0;
  v_updated public.project_sources%rowtype;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  if p_source_id is null then
    raise exception '[VALIDATION_ERROR] sourceId is required.';
  end if;

  if p_source_type is null and p_source_label is null and p_raw_text is null then
    raise exception '[VALIDATION_ERROR] Provide at least one source field to update.';
  end if;

  -- Resolve parent project_id cleanly before locking so we always acquire
  -- projects FOR UPDATE strictly prior to project_sources FOR UPDATE.
  select ps.project_id
  into v_project_id
  from public.project_sources ps
  where ps.id = p_source_id
    and ps.owner_id = v_user_id;

  if not found then
    raise exception '[NOT_FOUND] Project source was not found.' using errcode = 'P0002';
  end if;

  select p.*
  into v_project
  from public.projects p
  where p.id = v_project_id
    and p.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Project was not found.' using errcode = 'P0002';
  end if;

  select ps.*
  into v_source
  from public.project_sources ps
  where ps.id = p_source_id
    and ps.project_id = v_project_id
    and ps.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Project source was not found.' using errcode = 'P0002';
  end if;

  if v_project.status = 'archived' then
    raise exception '[CONFLICT] Archived projects cannot modify client instruction sources.';
  end if;

  -- Preserve historical provenance: analyzed or evidence-cited sources are immutable.
  if exists (
    select 1
    from public.analysis_run_sources ars
    where ars.project_source_id = v_source.id
  ) or exists (
    select 1
    from public.requirement_evidence re
    where re.project_source_id = v_source.id
  ) then
    raise exception '[CONFLICT] Sources already referenced by analysis runs or requirement evidence cannot be modified.';
  end if;

  v_next_type := case
    when p_source_type is not null then pg_catalog.btrim(p_source_type)
    else v_source.source_type
  end;
  if v_next_type not in ('transcript', 'document', 'email', 'note') then
    raise exception '[VALIDATION_ERROR] Source type must be one of transcript, document, email, or note.';
  end if;

  v_next_label := case
    when p_source_label is not null then pg_catalog.btrim(p_source_label)
    else v_source.source_label
  end;
  if pg_catalog.char_length(v_next_label) not between 1 and 140 then
    raise exception '[VALIDATION_ERROR] Source label must be between 1 and 140 characters.';
  end if;

  v_next_text := case
    when p_raw_text is not null then pg_catalog.btrim(p_raw_text)
    else v_source.raw_text
  end;
  v_next_char_count := pg_catalog.char_length(v_next_text);
  if v_next_char_count < 20 or v_next_char_count > 50000 then
    raise exception '[VALIDATION_ERROR] Source text must be between 20 and 50000 characters.';
  end if;

  v_next_hash := pg_catalog.md5(v_next_text);

  -- Enforce 180,000 aggregate character limit excluding current source row
  select coalesce(sum(ps.char_count), 0)::bigint
  into v_other_chars
  from public.project_sources ps
  where ps.project_id = v_project.id
    and ps.owner_id = v_user_id
    and ps.id <> v_source.id;

  if v_other_chars + v_next_char_count > 180000 then
    raise exception '[UNPROCESSABLE_ENTITY] Aggregate source character count exceeds the 180000 character limit.';
  end if;

  -- Prevent ambiguous collision with another source carrying identical dedup tuple
  if exists (
    select 1
    from public.project_sources ps
    where ps.project_id = v_project.id
      and ps.source_type = v_next_type
      and ps.source_label = v_next_label
      and ps.content_hash = v_next_hash
      and ps.id <> v_source.id
  ) then
    raise exception '[CONFLICT] Another source with the same type, label, and content already exists in this project.';
  end if;

  update public.project_sources
  set source_type = v_next_type,
      source_label = v_next_label,
      content_hash = v_next_hash,
      raw_text = v_next_text,
      char_count = v_next_char_count
  where id = v_source.id
  returning * into v_updated;

  return v_updated;
end;
$$;

-- ============================================================================
-- 3. Explicit ACL Hardening (000007-compliant)
-- ============================================================================

alter function public.create_project_source(uuid, text, text, text) owner to postgres;
alter function public.update_project_source(uuid, text, text, text) owner to postgres;

revoke all on function public.create_project_source(uuid, text, text, text) from public, anon, service_role;
grant execute on function public.create_project_source(uuid, text, text, text) to authenticated;

revoke all on function public.update_project_source(uuid, text, text, text) from public, anon, service_role;
grant execute on function public.update_project_source(uuid, text, text, text) to authenticated;
```

---

## 4. Security & Privilege Matrix

### Table Privileges (`public.project_sources` — Unchanged)

| Role | `SELECT` | `INSERT` | `UPDATE` | `DELETE` | RLS Enforcement |
| :--- | :---: | :---: | :---: | :---: | :--- |
| `PUBLIC` | `false` | `false` | `false` | `false` | N/A |
| `anon` | `false` | `false` | `false` | `false` | N/A |
| `service_role` | `false` | `false` | `false` | `false` | Revoked in `000007` |
| `authenticated` | **`true`** | `false` | `false` | `false` | `auth.uid() = owner_id` |

### RPC Privileges & Ownership Invariants

| Function | `PUBLIC` | `anon` | `service_role` | `authenticated` | `SECURITY DEFINER` / `search_path` / Owner | Ownership Derivation |
| :--- | :---: | :---: | :---: | :---: | :--- | :--- |
| `public.create_project_source` | `false` | `false` | `false` | **`true`** | `true` / `""` / `postgres` | `auth.uid()` checked against `projects.owner_id` (`P0002` on mismatch) |
| `public.update_project_source` | `false` | `false` | `false` | **`true`** | `true` / `""` / `postgres` | `auth.uid()` checked against `project_sources.owner_id` and `projects.owner_id` (`P0002` on mismatch) |

### Error-Tag Compatibility with [`src/lib/api/db-errors.ts`](../../src/lib/api/db-errors.ts)

| Condition | Raised SQL Tag / Code | Mapped HTTP Status & Error Code |
| :--- | :--- | :--- |
| Missing `auth.uid()` | `[UNAUTHORIZED]` | `401 UNAUTHORIZED` |
| Invalid type / blank label / `<20` or `>50,000` chars / empty PATCH | `[VALIDATION_ERROR]` | `400 VALIDATION_ERROR` |
| Missing or unowned `project_id` / `source_id` | `[NOT_FOUND]` + `P0002` | `404 NOT_FOUND` |
| Archived project / immutable analyzed source / duplicate collision | `[CONFLICT]` | `409 CONFLICT` |
| `>= 10` sources or `> 180,000` aggregate characters | `[UNPROCESSABLE_ENTITY]` | `422 UNPROCESSABLE_ENTITY` |

---

## 5. Concurrency, Locking Strategy, Deadlocks & Transaction Safety

### Canonical Lock Order Across All Workflows

Every transaction touching `public.projects`, `public.analysis_runs`, or `public.project_sources` must preserve a strict hierarchical lock order:

1. `claim_analysis_run()`: `projects FOR UPDATE` -> `analysis_runs FOR UPDATE` -> `project_sources` (`INSERT ON CONFLICT DO UPDATE`) -> `analysis_run_sources` (`INSERT`)
2. `complete_analysis_run_persistence()` / `fail_analysis_run()`: `projects FOR UPDATE` -> `analysis_runs FOR UPDATE`
3. **`create_project_source()`:** **`projects FOR UPDATE` -> reads/inserts `project_sources`**
4. **`update_project_source()`:** resolves `project_id` unlocked (`owner_id = auth.uid()`), then **`projects FOR UPDATE` -> `project_sources FOR UPDATE` -> checks `analysis_run_sources` & `requirement_evidence` -> `UPDATE project_sources`**

### Scenario Analysis

- **Concurrent `create_project_source` requests:**
  - Two simultaneous calls on the same `project_id` serialize strictly at `SELECT ... FROM public.projects WHERE id = p_project_id FOR UPDATE`.
  - Transaction B waits until Transaction A commits or rolls back; when Transaction B acquires the lock, `count(*)` and `sum(char_count)` observe Transaction A's committed rows under `READ COMMITTED`, preventing race bypasses of the `10`-source or `180,000`-char limits.
- **Concurrent duplicate submission race:**
  - Because both serialize on `projects FOR UPDATE`, Transaction A inserts `(project_id, source_type, source_label, content_hash)` and commits `{ replayed: false, source }`, and Transaction B finds the newly committed row in its dedup `SELECT` and returns `{ replayed: true, source }`. Zero `23505` duplicate errors occur.
- **Concurrent `create_project_source` vs `claim_analysis_run`:**
  - Both acquire `projects(p_project_id) FOR UPDATE` first. Neither ever holds a child lock while waiting for `projects`, guaranteeing **no lock inversion and zero `40P01` deadlocks**.
- **Concurrent `update_project_source` vs `claim_analysis_run`:**
  - If `claim_analysis_run` locks `projects` first, inserts `analysis_run_sources` linking `project_source_id`, and commits, `update_project_source` next acquires `projects`, locks `project_sources`, sees `EXISTS (SELECT 1 FROM public.analysis_run_sources WHERE project_source_id = v_source.id)`, and cleanly fails with `[CONFLICT]` (`409`) without mutating historical snapshots.
  - Conversely, if `update_project_source` acquires `projects` first, `claim_analysis_run` waits until update commits before snapshotting.
- **Why pre-lookup in `update_project_source` is safe:**
  - The initial `SELECT ps.project_id` without `FOR UPDATE` acquires no persistent lock (`READ COMMITTED` snapshot). Only after locking parent `projects FOR UPDATE` does `update_project_source` re-read and lock `project_sources FOR UPDATE` (`WHERE id = p_source_id AND project_id = v_project_id AND owner_id = v_user_id`), re-checking existence cleanly.
- **Transaction Rollback Behavior:**
  - Both RPCs execute in a single atomic PL/pgSQL transaction. Any check-constraint violation, limit failure, or concurrency exception rolls back every write cleanly with zero partial `project_sources` or `updated_at` changes.

---

## 6. Additional Security Review: Direct Protection of `projects.status` & `projects.readiness_score`

### Finding

Because `000007` grants table-wide `UPDATE` on `public.projects` to `authenticated`, and the browser has `NEXT_PUBLIC_SUPABASE_URL` + `NEXT_PUBLIC_SUPABASE_ANON_KEY`, an authenticated user holding a valid Supabase session JWT could call PostgREST directly (`PATCH /rest/v1/projects?id=eq.<id>` or `POST /rest/v1/projects` with custom `status` / `readiness_score`) to:
- Change `projects.readiness_score` directly or set `projects.status = 'ready'` without passing readiness gates;
- Reset `'archived'` -> `'draft'` directly via REST, bypassing the application's archive-only guardrail (`SupabaseProjectService.updateProject`) and re-enabling `claim_analysis_run`.

### Impact Evaluation

- **Critical workflow gates are NOT compromised directly:** `create_requirement_brief_version`, `enforce_checklist_requirement_approved`, and `compute_project_readiness_metrics` inspect underlying `requirements`, `missing_information`, and `clarification_responses` rather than trusting `projects.status` or `projects.readiness_score`.
- **Lifecycle/UI integrity IS bypassable via direct PostgREST:** Archival immutability and dashboard status/score trustworthiness still rely on application routing protections today unless hardened at the DB layer.

### Why NOT Bundled Into Migration `000009`

Hardening `projects.status` and `projects.readiness_score` safely in PostgreSQL requires **coordinated changes across unrelated subsystems**:
1. Creating a `BEFORE INSERT OR UPDATE` trigger on `public.projects` (`enforce_project_lifecycle_invariants`) using a transaction-local GUC (`briefready.allow_system_project_mutation`), **or** replacing direct `UPDATE` with a new `update_project_details` + `archive_project` RPC and column/table DML revocation; and
2. Updating **four existing core RPCs** (`claim_analysis_run`, `complete_analysis_run_persistence`, `fail_analysis_run`, `record_readiness_assessment`) to set that GUC cleanly and pass full P4.3/P4.5/P4.10 behavioral testing.

Mixing those unrelated edits into Migration `000009` increases blast radius on already-verified Phase 3.3.3 analysis/readiness RPCs. Therefore:
- **Keep Migration `000009` strictly minimal** (`create_project_source` + `update_project_source` + their ACLs only) to unblock P4.2 safely.
- **Defer `projects` column/trigger protection cleanly to a dedicated security hardening migration (`000010` — tracked in `D07`)** where either a GUC-guarded `BEFORE INSERT OR UPDATE` trigger on `projects` (enforcing `INSERT status = 'draft' AND readiness_score IS NULL`, blocking updates out of `'archived'`, and blocking client changes to `readiness_score` or system statuses) is added alongside GUC updates to the 4 existing RPCs and end-to-end tests.

---

## 7. Application RPC Integration Requirements (After `000009` Approval & Deployment)

When Migration `000009` is reviewed, applied to `ubgompdlvsubvhatafao`, and approved for code integration:

1. **[`src/types/database.ts`](../../src/types/database.ts):** Add TypeScript RPC definitions under `Database["public"]["Functions"]`:
   - `create_project_source`: `Args: { p_project_id: string; p_source_type: Exclude<SourceType, "clarification">; p_source_label: string; p_raw_text: string }`, `Returns: Json`
   - `update_project_source`: `Args: { p_source_id: string; p_source_type?: Exclude<SourceType, "clarification"> | null; p_source_label?: string | null; p_raw_text?: string | null }`, `Returns: Database["public"]["Tables"]["project_sources"]["Row"]`
2. **[`src/services/project.service.ts`](../../src/services/project.service.ts):**
   - Replace the `NotImplementedServiceError` halt in `createProjectSource` with `supabase.rpc("create_project_source", ...)` wrapped in `unwrapSingleResult(...)`, parsing `{ replayed, source }` (returning `{ source, replayed }` cleanly if exposing `replayed` metadata on the route).
   - Replace the `NotImplementedServiceError` halt in `updateProjectSource` with pre-check verifying `sourceId` belongs to `parsed.projectId` (`listProjectSources` or `eq("project_id", parsed.projectId)`) so `projectId` route mismatches return `404`, then invoke `supabase.rpc("update_project_source", ...)` and map the returned row.
   - *(Note on `update_project_source` signature)*: Taking `p_source_id` cleanly matches sibling RPCs (`review_requirement_approval`, `update_requirement_details`, `review_clarification_response_atomic`), while `src/services/project.service.ts` verifies the source belongs to route `projectId` (or `update_project_source` ensures `owner_id` ownership — verifying `(p_source_id, projectId)` ownership before calling `update_project_source` keeps `/api/projects/[projectId]/sources` route scoping exact!).
3. **[`src/app/api/projects/[projectId]/sources/route.ts`](../../src/app/api/projects/%5BprojectId%5D/sources/route.ts):**
   - `POST`: Return `201` (`replayed === false`) or `200` with `apiSuccess({ source }, 200, requestId, { replayed: true })` (`replayed === true`).
   - `PATCH`: Return `200` `apiSuccess({ source }, 200, requestId)`.
4. **[`tests/unit/sql-migrations-audit.test.ts`](../../tests/unit/sql-migrations-audit.test.ts):**
   - Add `20261207000009_...sql` to `migrationFiles`, assert `SET search_path = ''`, canonical `projects -> project_sources` lock ordering, `REVOKE ALL ... FROM public, anon, service_role`, `GRANT EXECUTE ... TO authenticated`, and `project_sources` table remains `SELECT`-only for `authenticated`.
5. **[`docs/API_CONTRACTS.md`](../API_CONTRACTS.md) & [`docs/deployment/supabase-development-state.md`](../deployment/supabase-development-state.md):**
   - Update `/api/projects/[projectId]/sources` status from `501` to implemented (`201`/`200`) and refresh live catalog inventory once applied.

---

## 8. Test Cases Required Upon Implementation

### A. Static SQL & Migration Audit Tests (`tests/unit/sql-migrations-audit.test.ts`)
- Balanced SQL syntax, `SECURITY DEFINER`, `SET search_path = ''`, owner `postgres`.
- `projects FOR UPDATE` precedes `project_sources` lock/insert/update in both RPCs.
- Direct DML on `public.project_sources` remains revoked; only `authenticated` holds `EXECUTE`.

### B. Unit / Mocked Service & Route Tests (`tests/unit/project-service.test.ts`)
- Mocked `.rpc("create_project_source")` returning `{ replayed: false, source }` (`201`) and `{ replayed: true, source }` (`200`, `meta.replayed = true`).
- Mocked `.rpc("update_project_source")` returning updated `project_sources` row (`200`), and enforcing `projectId` mismatch check (`404`) and all SQL error translations (`[UNAUTHORIZED]` -> `401`, `[NOT_FOUND]` -> `404`, `[VALIDATION_ERROR]` -> `400`, `[CONFLICT]` -> `409`, `[UNPROCESSABLE_ENTITY]` -> `422`).
- Existing `501` test assertions updated to verify real `201`/`200` flows once migration is applied.

### C. Live Supabase Behavioral & Concurrency Security Tests (Targeting `ubgompdlvsubvhatafao` Using Unique Isolated Test Users — Retaining the 29 Synthetic Rows)
1. **ACL & Direct-Write Blocking:** `anon`, `service_role`, and `authenticated` direct `INSERT`/`UPDATE`/`DELETE` into `public.project_sources` still fail (`42501`); `anon` & `service_role` cannot `EXECUTE create_project_source` / `update_project_source`.
2. **Ownership Isolation (`404`):** User B calling `create_project_source` / `update_project_source` on User A's project/source fails with `P0002 [NOT_FOUND]`.
3. **Archived Project Blocking (`409`):** Both RPCs fail with `[CONFLICT]` on `'archived'` projects.
4. **Source Bounds & Exact Outer-Trimmed Deduplication:**
   - Rejects `'clarification'` type, blank/over-140 label, `<20` or `>50,000` trimmed text (`[VALIDATION_ERROR]`).
   - Creating the exact `(type, label, trimmed_text)` returns `{ replayed: true }` with same UUID, works cleanly even at `10` sources, and deduplicates cleanly with a subsequent `claim_analysis_run()` call (zero duplicate `project_sources` rows).
   - Rejects 11th distinct source (`[UNPROCESSABLE_ENTITY]`) and aggregate `> 180,000` chars across existing sources (`[UNPROCESSABLE_ENTITY]`).
5. **Update Excluding Current Row & Collision Prevention:** Updating source `A` when `sum(others) + new_len <= 180,000` succeeds even when `sum(all_old) + new_len > 180,000`; colliding with another row's dedup tuple raises `[CONFLICT]`.
6. **Provenance Immutability (`409`):** Once `claim_analysis_run` links `analysis_run_sources.project_source_id`, `update_project_source` rejects modifications with `[CONFLICT]`.
7. **Concurrent Capacity Serialization:** Firing concurrent `create_project_source` calls near source `10` or `180,000` chars commits strictly within caps without race bypass or `40P01` deadlock.

---

## 9. Risks & Design Alternatives Considered

| Topic | Chosen Design | Alternative Considered | Trade-off & Mitigation |
| :--- | :--- | :--- | :--- |
| **`create_project_source` Return Shape** | `jsonb { replayed, source }` | `returns public.project_sources` | `jsonb` communicates dedup replay cleanly (`201` vs `200` `replayed: true`), matching `claim_analysis_run` and `review_clarification_response_atomic`, at small cost of mapping one extra JSON wrapper in `project.service.ts`. |
| **`content_hash` Algorithm** | `pg_catalog.md5(v_raw_text)` | SHA-256 (`digest(..., 'sha256')`) | `claim_analysis_run()` (`000008` L189) uses `pg_catalog.md5(v_src_text)` without `pgcrypto` extension dependency; matching MD5 guarantees deduplication compatibility across standalone creates and run claims. Note: future `contentHash` mismatches only occur if callers override `contentHash` in `p_sources`; normalize consistently via helper. |
| **Source `raw_text` Whitespace Normalization** | Outer `pg_catalog.btrim(raw_text)` only | Zero trimming vs aggressive internal whitespace collapse | Outer `btrim` matches `claim_analysis_run()` (`000008` L79, L187) so MD5 hashes stay identical while preserving all internal newlines and formatting intact. |
| **`update_project_source` Parameters** | `(p_source_id, ...)` verifying `project_id` internally & in service | Requiring `(p_project_id, p_source_id, ...)` in SQL | Single-ID RPC matches all sibling item RPCs (`review_requirement_approval`, `update_requirement_details`, `add_client_instruction_evidence`); `SupabaseProjectService.updateProjectSource` verifies source belongs to route `projectId` before invoking RPC (or `p_project_id` can be added as an optional/required 2nd safeguard if preferred). |
| **Dedup on Same `(type, lower(label))` with Different Content** | Follow `uq_project_sources_dedup` (`exact label + hash`) | Reject any duplicate `(type, lower(label))` even with different content | Allows storing revised document snapshots across runs cleanly (preserving historical `analysis_run_sources` lineage), while `claim_analysis_run` validates per-run `(sourceType, lower(label))` uniqueness. Note: in UI, warn users if two sources share identical type+label with different content before submitting together in one multi-source run. |
| **`projects.status` & `readiness_score` Trigger** | Separate migration (`000010`) | Bundle into `000009` | Keeps `000009` small, reversible, and zero-risk to verified analysis/readiness RPCs (`D07` consistency). |
