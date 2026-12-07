-- BriefReady B3.2 Migration 000006: Critical SQL Security, Lock-Ordering, Provenance & Workflow Remediation
-- Resolves B3.1 audit findings C1, H1, H2, H3, H4, H5, M1, M2, M3, M4, and L1
-- without altering earlier migration history.

-- ============================================================================
-- 1. H3: Privilege Hardening on Protected Workflow Tables
--    Revoke direct authenticated DML where controlled RPCs own state transitions
--    and tighten baseline SELECT/INSERT/UPDATE RLS policies to TO authenticated.
-- ============================================================================

-- Replace legacy baseline policies that lacked TO authenticated on projects
drop policy if exists "Users can view their own projects" on public.projects;
create policy "Users can view their own projects"
  on public.projects for select
  to authenticated
  using (auth.uid() = owner_id);

drop policy if exists "Users can create their own projects" on public.projects;
create policy "Users can create their own projects"
  on public.projects for insert
  to authenticated
  with check (auth.uid() = owner_id);

drop policy if exists "Users can update their own projects" on public.projects;
create policy "Users can update their own projects"
  on public.projects for update
  to authenticated
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

drop policy if exists "Users can delete their own projects" on public.projects;

-- project_sources: read-only for authenticated clients; written strictly by claim_analysis_run()
drop policy if exists "Users can create their own project sources" on public.project_sources;
drop policy if exists "Users can update their own project sources" on public.project_sources;
revoke insert, update, delete on public.project_sources from public, anon, authenticated;
grant select on public.project_sources to authenticated;

-- analysis_runs: read-only for authenticated clients; mutated strictly via claim/renew/complete/fail RPCs
drop policy if exists "Users can create their own analysis runs" on public.analysis_runs;
drop policy if exists "Users can update their own analysis runs" on public.analysis_runs;
revoke insert, update, delete on public.analysis_runs from public, anon, authenticated;
grant select on public.analysis_runs to authenticated;

-- analysis_run_sources: immutable snapshots written strictly by claim_analysis_run()
drop policy if exists "Users can create their own analysis run sources" on public.analysis_run_sources;
revoke insert, update, delete on public.analysis_run_sources from public, anon, authenticated;
grant select on public.analysis_run_sources to authenticated;

-- requirements: read via RLS; all creates/edits/approvals/supersessions flow through SECURITY DEFINER RPCs
drop policy if exists "Users can view their own requirements" on public.requirements;
create policy "Users can view their own requirements"
  on public.requirements for select
  to authenticated
  using (auth.uid() = owner_id);

drop policy if exists "Users can create their own requirements" on public.requirements;
drop policy if exists "Users can update their own requirements" on public.requirements;
drop policy if exists "Users can delete their own requirements" on public.requirements;
revoke insert, update, delete on public.requirements from public, anon, authenticated;
grant select on public.requirements to authenticated;

-- requirement_evidence: read via RLS; writes strictly via AI persistence, clarification review, or client-instruction RPC
drop policy if exists "Users can view their own requirement evidence" on public.requirement_evidence;
create policy "Users can view their own requirement evidence"
  on public.requirement_evidence for select
  to authenticated
  using (auth.uid() = owner_id);

drop policy if exists "Users can create their own requirement evidence" on public.requirement_evidence;
drop policy if exists "Users can update their own requirement evidence" on public.requirement_evidence;
drop policy if exists "Users can delete their own requirement evidence" on public.requirement_evidence;
revoke insert, update, delete on public.requirement_evidence from public, anon, authenticated;
grant select on public.requirement_evidence to authenticated;

-- clarification_responses: direct INSERT limited strictly to pending_review with no evidence targets;
-- review transitions happen exclusively inside review_clarification_response_atomic()
drop policy if exists "Users can view their own clarification responses" on public.clarification_responses;
create policy "Users can view their own clarification responses"
  on public.clarification_responses for select
  to authenticated
  using (auth.uid() = owner_id);

drop policy if exists "Users can create their own clarification responses" on public.clarification_responses;
create policy "Users can create their own clarification responses"
  on public.clarification_responses for insert
  to authenticated
  with check (
    auth.uid() = owner_id
    and review_status = 'pending_review'
    and reviewed_by is null
    and reviewed_at is null
    and review_notes is null
    and cardinality(evidence_target_requirement_ids) = 0
    and exists (
      select 1 from public.clarification_questions q
      where q.id = public.clarification_responses.question_id
        and q.project_id = public.clarification_responses.project_id
        and q.owner_id = auth.uid()
    )
  );

drop policy if exists "Users can update their own clarification responses" on public.clarification_responses;
drop policy if exists "Users can delete their own clarification responses" on public.clarification_responses;
revoke update, delete on public.clarification_responses from public, anon, authenticated;
grant select, insert on public.clarification_responses to authenticated;

-- requirement_briefs: read via RLS; created/updated strictly via versioned brief RPCs
drop policy if exists "Users can view their own briefs" on public.requirement_briefs;
create policy "Users can view their own briefs"
  on public.requirement_briefs for select
  to authenticated
  using (auth.uid() = owner_id);

drop policy if exists "Users can create their own briefs" on public.requirement_briefs;
drop policy if exists "Users can update their own briefs" on public.requirement_briefs;
revoke insert, update, delete on public.requirement_briefs from public, anon, authenticated;
grant select on public.requirement_briefs to authenticated;

-- readiness_assessments: read via RLS; persisted strictly via record_readiness_assessment()
drop policy if exists "Users can view their own readiness assessments" on public.readiness_assessments;
create policy "Users can view their own readiness assessments"
  on public.readiness_assessments for select
  to authenticated
  using (auth.uid() = owner_id);

drop policy if exists "Users can create their own readiness assessments" on public.readiness_assessments;
revoke insert, update, delete on public.readiness_assessments from public, anon, authenticated;
grant select on public.readiness_assessments to authenticated;

-- Normalize SELECT/DELETE baseline policies on remaining tables to explicitly target TO authenticated
drop policy if exists "Users can view their own missing information" on public.missing_information;
create policy "Users can view their own missing information"
  on public.missing_information for select
  to authenticated
  using (auth.uid() = owner_id);

drop policy if exists "Users can delete their own missing information" on public.missing_information;
create policy "Users can delete their own missing information"
  on public.missing_information for delete
  to authenticated
  using (auth.uid() = owner_id);

drop policy if exists "Users can view their own clarification questions" on public.clarification_questions;
create policy "Users can view their own clarification questions"
  on public.clarification_questions for select
  to authenticated
  using (auth.uid() = owner_id);

drop policy if exists "Users can delete their own clarification questions" on public.clarification_questions;
create policy "Users can delete their own clarification questions"
  on public.clarification_questions for delete
  to authenticated
  using (auth.uid() = owner_id);

drop policy if exists "Users can view their own checklist tasks" on public.checklist_tasks;
create policy "Users can view their own checklist tasks"
  on public.checklist_tasks for select
  to authenticated
  using (auth.uid() = owner_id);

drop policy if exists "Users can delete their own checklist tasks" on public.checklist_tasks;
create policy "Users can delete their own checklist tasks"
  on public.checklist_tasks for delete
  to authenticated
  using (auth.uid() = owner_id);

-- ============================================================================
-- 2. H4 & M4: Strengthened Provenance Foreign Keys & Non-Empty Text Constraints
-- ============================================================================

-- Expose full authoritative tuple on analysis_run_sources so requirement_evidence FK
-- enforces id, run, slot, project, owner, source_type, and source_label without NULL bypass.
alter table public.analysis_run_sources
  add constraint uq_analysis_run_sources_authoritative_provenance
    unique (
      id,
      analysis_run_id,
      source_temp_key,
      project_id,
      owner_id,
      source_type,
      source_label
    );

-- Strengthen requirement_evidence foreign keys without putting nullable project_source_id
-- inside the MATCH SIMPLE analysis_run_sources composite FK.
alter table public.requirement_evidence
  drop constraint if exists requirement_evidence_project_source_id_fkey,
  drop constraint if exists fk_requirement_evidence_run_source_slot,
  add constraint fk_requirement_evidence_project_source_owned
    foreign key (project_source_id, project_id, owner_id)
    references public.project_sources(id, project_id, owner_id)
    on delete restrict,
  add constraint fk_requirement_evidence_authoritative_run_slot
    foreign key (
      analysis_run_source_id,
      analysis_run_id,
      source_temp_key,
      project_id,
      owner_id,
      source_type,
      source_label
    )
    references public.analysis_run_sources(
      id,
      analysis_run_id,
      source_temp_key,
      project_id,
      owner_id,
      source_type,
      source_label
    )
    on delete restrict;

-- M4: Trimmed non-empty text constraints (NOT VALID preserves pre-existing rows while blocking invalid new/updated writes)
alter table public.requirements
  add constraint chk_requirements_title_nonempty
    check (pg_catalog.char_length(pg_catalog.btrim(title)) between 1 and 200) not valid,
  add constraint chk_requirements_description_nonempty
    check (pg_catalog.char_length(pg_catalog.btrim(description)) between 1 and 4000) not valid;

alter table public.requirement_evidence
  add constraint chk_requirement_evidence_source_label_nonempty
    check (pg_catalog.char_length(pg_catalog.btrim(source_label)) between 1 and 160) not valid,
  add constraint chk_requirement_evidence_excerpt_nonempty
    check (pg_catalog.char_length(pg_catalog.btrim(excerpt)) between 1 and 2000) not valid;

alter table public.clarification_responses
  add constraint chk_clarification_responses_text_nonempty
    check (pg_catalog.char_length(pg_catalog.btrim(response_text)) between 1 and 5000) not valid;

-- ============================================================================
-- 3. C1, H5 & Checklist Trigger Hardening
-- ============================================================================

-- C1: NULL-safe supersession guard + run mode check (combined with revoked direct DML on requirements)
create or replace function public.enforce_requirement_lifecycle_invariants()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_conflict_project uuid;
  v_conflict_owner uuid;
  v_supersede_run_project uuid;
  v_supersede_run_owner uuid;
  v_supersede_mode text;
  v_supersede_status text;
begin
  if new.conflicts_with_requirement_id is not null then
    select r.project_id, r.owner_id
    into v_conflict_project, v_conflict_owner
    from public.requirements r
    where r.id = new.conflicts_with_requirement_id;

    if v_conflict_project is null or v_conflict_project <> new.project_id or v_conflict_owner <> new.owner_id then
      raise exception 'Conflict target requirement must belong to the same owned project.';
    end if;
  end if;

  if new.approval_status = 'superseded' then
    if tg_op = 'INSERT' then
      raise exception 'Requirements cannot be inserted directly in superseded state.';
    end if;

    if old.approval_status not in ('pending', 'needs_revision') then
      raise exception 'Only pending or needs_revision requirements can be superseded (current status: %).', old.approval_status;
    end if;

    -- NULL-safe GUC check + mandatory execution inside trusted RPC path
    if pg_catalog.current_setting('briefready.allow_system_supersede', true) is distinct from 'true' then
      raise exception 'Superseded status is system-managed and may only be applied by trusted analysis persistence.';
    end if;

    select ar.project_id, ar.owner_id, ar.reanalysis_mode, ar.status
    into v_supersede_run_project, v_supersede_run_owner, v_supersede_mode, v_supersede_status
    from public.analysis_runs ar
    where ar.id = new.superseded_by_run_id;

    if v_supersede_run_project is null
       or v_supersede_run_project <> new.project_id
       or v_supersede_run_owner <> new.owner_id then
      raise exception 'Superseding analysis_run must belong to the same owned project.';
    end if;

    if v_supersede_mode <> 'supersede_pending' or v_supersede_status <> 'running' then
      raise exception 'Superseding analysis_run must be an active running supersede_pending run.';
    end if;
  end if;

  -- Preserve material-edit approval reset when an approved requirement changes scope/classification
  if tg_op = 'UPDATE' and old.approval_status = 'approved' and new.approval_status = 'approved' then
    if new.title is distinct from old.title
       or new.description is distinct from old.description
       or new.category is distinct from old.category
       or new.classification is distinct from old.classification then
      new.approval_status = 'pending';
      new.approved_by = null;
      new.approved_at = null;
    end if;
  end if;

  if new.approval_status = 'approved' and new.approved_at is null then
    new.approved_at = timezone('utc', pg_catalog.now());
  elsif new.approval_status <> 'approved' then
    new.approved_by = null;
    new.approved_at = null;
  end if;

  return new;
end;
$$;

-- H4/Trigger: Also enforce project_source_id consistency with analysis_run_sources when AI evidence cites both
create or replace function public.enforce_requirement_evidence_provenance()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_resp_project_id uuid;
  v_resp_owner_id uuid;
  v_resp_review_status text;
  v_ars_project_source_id uuid;
begin
  if new.clarification_response_id is not null then
    select cr.project_id, cr.owner_id, cr.review_status
    into v_resp_project_id, v_resp_owner_id, v_resp_review_status
    from public.clarification_responses cr
    where cr.id = new.clarification_response_id;

    if v_resp_project_id is null
       or v_resp_project_id <> new.project_id
       or v_resp_owner_id <> new.owner_id then
      raise exception 'Clarification evidence response must belong to the same owned project.';
    end if;

    if v_resp_review_status <> 'approved' then
      raise exception 'Only developer-approved clarification responses can become requirement evidence (current review_status: %).', v_resp_review_status;
    end if;
  end if;

  if new.analysis_run_source_id is not null then
    select ars.project_source_id
    into v_ars_project_source_id
    from public.analysis_run_sources ars
    where ars.id = new.analysis_run_source_id;

    if v_ars_project_source_id is null then
      raise exception 'Referenced analysis_run_sources row does not exist.';
    end if;

    if new.project_source_id is not null and new.project_source_id is distinct from v_ars_project_source_id then
      raise exception 'Evidence project_source_id does not match referenced analysis_run_sources snapshot.';
    end if;

    -- Backfill authoritative project_source_id from the snapshot
    new.project_source_id = v_ars_project_source_id;
  end if;

  return new;
end;
$$;

-- H5: Clarification response lifecycle & immutability guard
create or replace function public.enforce_clarification_response_lifecycle()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.review_status <> 'pending_review'
       or new.reviewed_by is not null
       or new.reviewed_at is not null
       or new.review_notes is not null
       or cardinality(new.evidence_target_requirement_ids) <> 0 then
      raise exception 'New clarification responses must enter in pending_review state with empty evidence targets and no review metadata.';
    end if;
    return new;
  end if;

  -- UPDATE transitions
  if old.review_status in ('approved', 'rejected') then
    if new.review_status is distinct from old.review_status then
      raise exception '[CONFLICT] Terminal clarification decision "%" cannot transition to "%".', old.review_status, new.review_status;
    end if;
  end if;

  if old.review_status = 'approved' and new.review_status <> 'approved' then
    if exists (
      select 1
      from public.requirement_evidence re
      where re.clarification_response_id = old.id
    ) then
      raise exception '[CONFLICT] Approved clarification response cannot be unapproved while requirement evidence references it.';
    end if;
  end if;

  if new.review_status <> 'approved' and cardinality(new.evidence_target_requirement_ids) > 0 then
    raise exception '[VALIDATION_ERROR] Only approved clarification responses can carry evidence target requirements.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_clarification_responses_lifecycle on public.clarification_responses;
create trigger trg_clarification_responses_lifecycle
  before insert or update on public.clarification_responses
  for each row execute function public.enforce_clarification_response_lifecycle();

-- Ensure checklist trigger runs cleanly on owner_id updates too + validate title non-empty
drop trigger if exists trg_checklist_tasks_require_approved on public.checklist_tasks;
create trigger trg_checklist_tasks_require_approved
  before insert or update of requirement_id, project_id, owner_id on public.checklist_tasks
  for each row execute function public.enforce_checklist_requirement_approved();

-- Guard contextual clarification_questions.associated_requirement_ids against NULLs or cross-project UUIDs
create or replace function public.enforce_clarification_question_associations()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_invalid_count integer;
begin
  if array_position(new.associated_requirement_ids, null) is not null then
    raise exception '[VALIDATION_ERROR] associated_requirement_ids cannot contain NULL values.';
  end if;

  if coalesce(array_length(new.associated_requirement_ids, 1), 0) > 0 then
    select count(*)
    into v_invalid_count
    from unnest(new.associated_requirement_ids) as assoc(req_id)
    where not exists (
      select 1
      from public.requirements r
      where r.id = assoc.req_id
        and r.project_id = new.project_id
        and r.owner_id = new.owner_id
    );

    if v_invalid_count > 0 then
      raise exception 'associated_requirement_ids must reference requirements in the same owned project.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_clarification_questions_associations on public.clarification_questions;
create trigger trg_clarification_questions_associations
  before insert or update on public.clarification_questions
  for each row execute function public.enforce_clarification_question_associations();

-- ============================================================================
-- 4. H1: Revoke Direct Authenticated Execution of supersede_pending_requirements
-- ============================================================================

create or replace function public.supersede_pending_requirements(
  p_project_id uuid,
  p_superseded_by_run_id uuid
)
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := timezone('utc', pg_catalog.now());
  v_run public.analysis_runs%rowtype;
  v_superseded_ids uuid[];
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  select ar.*
  into v_run
  from public.analysis_runs ar
  where ar.id = p_superseded_by_run_id
    and ar.project_id = p_project_id
    and ar.owner_id = v_user_id;

  if not found then
    raise exception '[NOT_FOUND] Analysis run was not found for project.' using errcode = 'P0002';
  end if;

  if v_run.status <> 'running' or v_run.reanalysis_mode <> 'supersede_pending' then
    raise exception '[CONFLICT] Supersession requires an active running run in supersede_pending mode.';
  end if;

  perform pg_catalog.set_config('briefready.allow_system_supersede', 'true', true);

  with updated as (
    update public.requirements r
    set approval_status = 'superseded',
        superseded_by_run_id = p_superseded_by_run_id,
        superseded_at = v_now
    where r.project_id = p_project_id
      and r.owner_id = v_user_id
      and r.approval_status in ('pending', 'needs_revision')
      and r.analysis_run_id is distinct from p_superseded_by_run_id
    returning r.id
  )
  select coalesce(array_agg(id), '{}'::uuid[])
  into v_superseded_ids
  from updated;

  return v_superseded_ids;
end;
$$;

-- H1: Internal-only helper; NEVER callable directly by PUBLIC, anon, or authenticated
revoke all on function public.supersede_pending_requirements(uuid, uuid) from public, anon, authenticated;

-- ============================================================================
-- 5. M1: Fix Readiness Metrics Function Ownership Derivation
-- ============================================================================

drop function if exists public.compute_project_readiness_metrics(uuid, uuid);

create or replace function public.compute_project_readiness_metrics(
  p_project_id uuid
)
returns jsonb
language plpgsql
security definer
stable
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_project_exists boolean;
  v_total_active integer := 0;
  v_confirmed_active integer := 0;
  v_unclear_active integer := 0;
  v_approved_active integer := 0;
  v_rejected_count integer := 0;
  v_superseded_count integer := 0;
  v_open_missing_info integer := 0;
  v_pending_clarification_reviews integer := 0;
  v_checklist_count integer := 0;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  select exists(
    select 1
    from public.projects p
    where p.id = p_project_id
      and p.owner_id = v_user_id
  )
  into v_project_exists;

  if not v_project_exists then
    raise exception '[NOT_FOUND] Requested project was not found.' using errcode = 'P0002';
  end if;

  select
    count(*) filter (where r.approval_status not in ('rejected', 'superseded')),
    count(*) filter (where r.approval_status not in ('rejected', 'superseded') and r.classification = 'confirmed'),
    count(*) filter (where r.approval_status not in ('rejected', 'superseded') and r.classification = 'unclear'),
    count(*) filter (where r.approval_status = 'approved'),
    count(*) filter (where r.approval_status = 'rejected'),
    count(*) filter (where r.approval_status = 'superseded')
  into
    v_total_active,
    v_confirmed_active,
    v_unclear_active,
    v_approved_active,
    v_rejected_count,
    v_superseded_count
  from public.requirements r
  where r.project_id = p_project_id
    and r.owner_id = v_user_id;

  select count(*)
  into v_open_missing_info
  from public.missing_information m
  where m.project_id = p_project_id
    and m.owner_id = v_user_id
    and m.status = 'open';

  select count(*)
  into v_pending_clarification_reviews
  from public.clarification_responses cr
  where cr.project_id = p_project_id
    and cr.owner_id = v_user_id
    and cr.review_status in ('pending_review', 'needs_followup');

  select count(*)
  into v_checklist_count
  from public.checklist_tasks ct
  where ct.project_id = p_project_id
    and ct.owner_id = v_user_id;

  return jsonb_build_object(
    'totalRequirements', coalesce(v_total_active, 0),
    'confirmedRequirements', coalesce(v_confirmed_active, 0),
    'unclearRequirements', coalesce(v_unclear_active, 0),
    'approvedRequirements', coalesce(v_approved_active, 0),
    'openMissingInfoCount', coalesce(v_open_missing_info, 0),
    'pendingClarificationReviewCount', coalesce(v_pending_clarification_reviews, 0),
    'checklistTaskCount', coalesce(v_checklist_count, 0),
    'rejectedRequirements', coalesce(v_rejected_count, 0),
    'supersededRequirements', coalesce(v_superseded_count, 0)
  );
end;
$$;

revoke all on function public.compute_project_readiness_metrics(uuid) from public, anon;
grant execute on function public.compute_project_readiness_metrics(uuid) to authenticated;

-- ============================================================================
-- 6. M2, H2, H4: Harden claim_analysis_run(), complete_analysis_run_persistence(),
--    and fail_analysis_run() with Source Bounds, Metadata Refresh, Lock Order,
--    and Fail-Closed Payload Validation
-- ============================================================================

-- M2: Source length bounds + reclaim metadata refresh + canonical projects -> analysis_runs locks
create or replace function public.claim_analysis_run(
  p_project_id uuid,
  p_idempotency_key text,
  p_request_hash text,
  p_reanalysis_mode text default 'append',
  p_model_name text default '',
  p_prompt_versions jsonb default '{}'::jsonb,
  p_sources jsonb default '[]'::jsonb,
  p_lease_seconds integer default 300
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := timezone('utc', pg_catalog.now());
  v_project public.projects%rowtype;
  v_run public.analysis_runs%rowtype;
  v_inserted_run_id uuid;
  v_claim_token uuid;
  v_lease_expires_at timestamptz;
  v_lease_secs integer;
  v_next_attempt integer;
  v_src_row record;
  v_src jsonb;
  v_src_idx integer;
  v_src_temp_key text;
  v_src_type text;
  v_src_label text;
  v_src_text text;
  v_src_hash text;
  v_char_count integer;
  v_total_char_count integer := 0;
  v_seen_temp_keys text[] := '{}'::text[];
  v_seen_type_labels text[] := '{}'::text[];
  v_type_label_key text;
  v_project_source_id uuid;
  v_sources_out jsonb;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  if p_idempotency_key is null or pg_catalog.char_length(pg_catalog.btrim(p_idempotency_key)) not between 1 and 128 then
    raise exception '[VALIDATION_ERROR] Idempotency-Key must be between 1 and 128 characters.';
  end if;

  if p_request_hash is null or pg_catalog.char_length(pg_catalog.btrim(p_request_hash)) = 0 then
    raise exception '[VALIDATION_ERROR] Request hash is required.';
  end if;

  if p_reanalysis_mode not in ('append', 'supersede_pending') then
    raise exception '[VALIDATION_ERROR] Invalid reanalysisMode: %.', p_reanalysis_mode;
  end if;

  if jsonb_typeof(p_sources) <> 'array' or jsonb_array_length(p_sources) not between 1 and 10 then
    raise exception '[VALIDATION_ERROR] Analysis runs require between 1 and 10 sources.';
  end if;

  -- M2: Validate source bounds (1..10, 20..50000 chars/source, <=180000 aggregate, unique keys/labels) upfront
  for v_src_row in
    select value as item, (ordinality - 1)::integer as idx
    from jsonb_array_elements(p_sources) with ordinality
  loop
    v_src := v_src_row.item;
    v_src_temp_key := pg_catalog.btrim(coalesce(v_src->>'sourceTempKey', ''));
    v_src_type := coalesce(nullif(pg_catalog.btrim(v_src->>'sourceType'), ''), 'document');
    v_src_label := pg_catalog.btrim(coalesce(v_src->>'sourceLabel', ''));
    v_src_text := pg_catalog.btrim(coalesce(v_src->>'sourceText', ''));
    v_char_count := pg_catalog.char_length(v_src_text);

    if pg_catalog.char_length(v_src_temp_key) not between 1 and 60 then
      raise exception '[VALIDATION_ERROR] Source at index % must define sourceTempKey (1..60 chars).', v_src_row.idx;
    end if;

    if v_src_temp_key = any(v_seen_temp_keys) then
      raise exception '[VALIDATION_ERROR] Duplicate sourceTempKey "%" in analysis sources.', v_src_temp_key;
    end if;
    v_seen_temp_keys := array_append(v_seen_temp_keys, v_src_temp_key);

    if v_src_type not in ('transcript', 'document', 'email', 'note', 'clarification') then
      raise exception '[VALIDATION_ERROR] Invalid sourceType "%" on source "%".', v_src_type, v_src_temp_key;
    end if;

    if pg_catalog.char_length(v_src_label) not between 1 and 140 then
      raise exception '[VALIDATION_ERROR] Source "%" must define sourceLabel (1..140 chars).', v_src_temp_key;
    end if;

    v_type_label_key := v_src_type || '::' || pg_catalog.lower(v_src_label);
    if v_type_label_key = any(v_seen_type_labels) then
      raise exception '[VALIDATION_ERROR] Duplicate (sourceType, sourceLabel) "%" for source "%".', v_src_label, v_src_temp_key;
    end if;
    v_seen_type_labels := array_append(v_seen_type_labels, v_type_label_key);

    if v_char_count < 20 or v_char_count > 50000 then
      raise exception '[VALIDATION_ERROR] Source "%" sourceText must be between 20 and 50000 trimmed characters.', v_src_temp_key;
    end if;

    v_total_char_count := v_total_char_count + v_char_count;
    if v_total_char_count > 180000 then
      raise exception '[VALIDATION_ERROR] Aggregate source character count exceeds the 180000 character limit.';
    end if;
  end loop;

  v_lease_secs := pg_catalog.least(pg_catalog.greatest(coalesce(p_lease_seconds, 300), 30), 1800);

  -- Canonical lock order: projects FOR UPDATE -> analysis_runs FOR UPDATE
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
    raise exception '[CONFLICT] Archived projects cannot start new analysis runs.';
  end if;

  v_claim_token := pg_catalog.gen_random_uuid();
  v_lease_expires_at := v_now + pg_catalog.make_interval(secs => v_lease_secs);

  insert into public.analysis_runs (
    project_id,
    owner_id,
    idempotency_key,
    request_hash,
    reanalysis_mode,
    status,
    project_summary_used,
    prompt_versions,
    model_name,
    claim_token,
    attempt_number,
    lease_expires_at,
    started_at
  )
  values (
    p_project_id,
    v_user_id,
    pg_catalog.btrim(p_idempotency_key),
    p_request_hash,
    p_reanalysis_mode,
    'running',
    nullif(pg_catalog.btrim(v_project.summary), ''),
    coalesce(p_prompt_versions, '{}'::jsonb),
    coalesce(nullif(pg_catalog.btrim(p_model_name), ''), 'gemini'),
    v_claim_token,
    1,
    v_lease_expires_at,
    v_now
  )
  on conflict (project_id, owner_id, idempotency_key) do nothing
  returning id into v_inserted_run_id;

  select ar.*
  into v_run
  from public.analysis_runs ar
  where ar.project_id = p_project_id
    and ar.owner_id = v_user_id
    and ar.idempotency_key = pg_catalog.btrim(p_idempotency_key)
  for update;

  if v_inserted_run_id is not null then
    for v_src_row in
      select value as item, (ordinality - 1)::integer as idx
      from jsonb_array_elements(p_sources) with ordinality
    loop
      v_src := v_src_row.item;
      v_src_idx := v_src_row.idx;
      v_src_temp_key := pg_catalog.btrim(v_src->>'sourceTempKey');
      v_src_type := pg_catalog.btrim(v_src->>'sourceType');
      v_src_label := pg_catalog.btrim(v_src->>'sourceLabel');
      v_src_text := pg_catalog.btrim(v_src->>'sourceText');
      v_char_count := pg_catalog.char_length(v_src_text);
      v_src_hash := coalesce(nullif(pg_catalog.btrim(v_src->>'contentHash'), ''), pg_catalog.md5(v_src_text));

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
        v_src_type,
        v_src_label,
        v_src_hash,
        v_src_text,
        v_char_count
      )
      on conflict (project_id, source_type, source_label, content_hash)
      do update set updated_at = v_now
      returning id into v_project_source_id;

      insert into public.analysis_run_sources (
        analysis_run_id,
        project_source_id,
        project_id,
        owner_id,
        source_temp_key,
        source_label,
        source_type,
        source_text,
        character_count,
        order_index
      )
      values (
        v_run.id,
        v_project_source_id,
        p_project_id,
        v_user_id,
        v_src_temp_key,
        v_src_label,
        v_src_type,
        v_src_text,
        v_char_count,
        v_src_idx
      );
    end loop;

    if v_project.status = 'draft' then
      update public.projects
      set status = 'analyzing'
      where id = p_project_id;
    end if;

    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', ars.id,
          'analysisRunId', ars.analysis_run_id,
          'projectSourceId', ars.project_source_id,
          'sourceTempKey', ars.source_temp_key,
          'sourceLabel', ars.source_label,
          'sourceType', ars.source_type,
          'characterCount', ars.character_count,
          'orderIndex', ars.order_index,
          'createdAt', ars.created_at
        )
        order by ars.order_index
      ),
      '[]'::jsonb
    )
    into v_sources_out
    from public.analysis_run_sources ars
    where ars.analysis_run_id = v_run.id;

    return jsonb_build_object(
      'replayed', false,
      'runId', v_run.id,
      'projectId', v_run.project_id,
      'status', v_run.status,
      'reanalysisMode', v_run.reanalysis_mode,
      'attemptNumber', v_run.attempt_number,
      'claimToken', v_run.claim_token,
      'leaseExpiresAt', v_run.lease_expires_at,
      'projectName', v_project.name,
      'projectSummary', coalesce(v_run.project_summary_used, v_project.summary),
      'sources', v_sources_out
    );
  end if;

  if v_run.request_hash <> p_request_hash then
    raise exception '[CONFLICT] Idempotency-Key cannot be reused with a different request payload.';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', ars.id,
        'analysisRunId', ars.analysis_run_id,
        'projectSourceId', ars.project_source_id,
        'sourceTempKey', ars.source_temp_key,
        'sourceLabel', ars.source_label,
        'sourceType', ars.source_type,
        'characterCount', ars.character_count,
        'orderIndex', ars.order_index,
        'createdAt', ars.created_at
      )
      order by ars.order_index
    ),
    '[]'::jsonb
  )
  into v_sources_out
  from public.analysis_run_sources ars
  where ars.analysis_run_id = v_run.id;

  if v_run.status = 'completed' then
    return jsonb_build_object(
      'replayed', true,
      'runId', v_run.id,
      'projectId', v_run.project_id,
      'status', v_run.status,
      'reanalysisMode', v_run.reanalysis_mode,
      'attemptNumber', v_run.attempt_number,
      'claimToken', null,
      'leaseExpiresAt', null,
      'analysisSummary', v_run.analysis_summary,
      'resultSummary', v_run.result_summary,
      'projectName', v_project.name,
      'projectSummary', coalesce(v_run.project_summary_used, v_project.summary),
      'sources', v_sources_out
    );
  end if;

  if v_run.status = 'running' and v_run.lease_expires_at is not null and v_run.lease_expires_at > v_now then
    raise exception '[CONFLICT] Analysis run % is currently executing with an active lease.', v_run.id;
  end if;

  -- M2: Refresh model_name and prompt_versions when reclaiming failed or expired run
  v_next_attempt := v_run.attempt_number + 1;
  v_claim_token := pg_catalog.gen_random_uuid();
  v_lease_expires_at := v_now + pg_catalog.make_interval(secs => v_lease_secs);

  update public.analysis_runs
  set status = 'running',
      attempt_number = v_next_attempt,
      claim_token = v_claim_token,
      lease_expires_at = v_lease_expires_at,
      model_name = coalesce(nullif(pg_catalog.btrim(p_model_name), ''), model_name),
      prompt_versions = case
        when p_prompt_versions is not null and p_prompt_versions <> '{}'::jsonb
          then p_prompt_versions
        else prompt_versions
      end,
      error_code = null,
      error_message = null,
      started_at = v_now,
      completed_at = null
  where id = v_run.id;

  return jsonb_build_object(
    'replayed', false,
    'runId', v_run.id,
    'projectId', v_run.project_id,
    'status', 'running',
    'reanalysisMode', v_run.reanalysis_mode,
    'attemptNumber', v_next_attempt,
    'claimToken', v_claim_token,
    'leaseExpiresAt', v_lease_expires_at,
    'projectName', v_project.name,
    'projectSummary', coalesce(v_run.project_summary_used, v_project.summary),
    'sources', v_sources_out
  );
end;
$$;

-- H2 + H4 + C1/H1: Canonical lock ordering + fail-closed validation in complete_analysis_run_persistence()
create or replace function public.complete_analysis_run_persistence(
  p_run_id uuid,
  p_claim_token uuid,
  p_attempt_number integer,
  p_analysis_summary text,
  p_requirements jsonb,
  p_missing_decisions jsonb default '[]'::jsonb,
  p_clarification_questions jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := timezone('utc', pg_catalog.now());
  v_project_id uuid;
  v_project public.projects%rowtype;
  v_run public.analysis_runs%rowtype;
  v_ars public.analysis_run_sources%rowtype;
  v_superseded_ids uuid[] := '{}'::uuid[];
  v_next_code_num integer;
  v_req_elem jsonb;
  v_ev_elem jsonb;
  v_gap_elem jsonb;
  v_clar_elem jsonb;
  v_req_temp_key text;
  v_gap_temp_key text;
  v_clar_temp_key text;
  v_req_id uuid;
  v_gap_id uuid;
  v_clar_id uuid;
  v_code text;
  v_req_map jsonb := '{}'::jsonb;
  v_gap_map jsonb := '{}'::jsonb;
  v_seen_clar_keys text[] := '{}'::text[];
  v_created_req_ids uuid[] := '{}'::uuid[];
  v_created_gap_ids uuid[] := '{}'::uuid[];
  v_created_clar_ids uuid[] := '{}'::uuid[];
  v_related_ids uuid[];
  v_rel_key text;
  v_rel_id uuid;
  v_target_gap_key text;
  v_target_req_key text;
  v_target_gap_id uuid;
  v_target_req_id uuid;
  v_confirmed_count integer := 0;
  v_unclear_count integer := 0;
  v_duplicate_candidate_count integer := 0;
  v_conflict_id uuid;
  v_conflict_kind text;
  v_ev_run_id_raw text;
  v_ev_run_source_id uuid;
  v_ev_temp_key text;
  v_ev_project_source_raw text;
  v_ev_source_type text;
  v_ev_source_label text;
  v_trimmed_summary text;
  v_run_summary jsonb;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  v_trimmed_summary := pg_catalog.btrim(coalesce(p_analysis_summary, ''));
  if pg_catalog.char_length(v_trimmed_summary) = 0 then
    raise exception '[VALIDATION_ERROR] analysisSummary is required and cannot be blank.';
  end if;

  if jsonb_typeof(p_requirements) <> 'array' then
    raise exception '[VALIDATION_ERROR] p_requirements must be a JSON array.';
  end if;

  if p_missing_decisions is not null and jsonb_typeof(p_missing_decisions) <> 'array' then
    raise exception '[VALIDATION_ERROR] p_missing_decisions must be a JSON array.';
  end if;

  if p_clarification_questions is not null and jsonb_typeof(p_clarification_questions) <> 'array' then
    raise exception '[VALIDATION_ERROR] p_clarification_questions must be a JSON array.';
  end if;

  -- H2 Step 1: Resolve project_id via non-locking lookup
  select ar.project_id
  into v_project_id
  from public.analysis_runs ar
  where ar.id = p_run_id
    and ar.owner_id = v_user_id;

  if v_project_id is null then
    raise exception '[NOT_FOUND] Analysis run was not found.' using errcode = 'P0002';
  end if;

  -- H2 Step 2: Lock owned project row FIRST
  select p.*
  into v_project
  from public.projects p
  where p.id = v_project_id
    and p.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Project was not found.' using errcode = 'P0002';
  end if;

  -- H2 Step 3 & 4: Lock analysis_runs row SECOND and revalidate fence
  select ar.*
  into v_run
  from public.analysis_runs ar
  where ar.id = p_run_id
    and ar.project_id = v_project.id
    and ar.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Analysis run was not found.' using errcode = 'P0002';
  end if;

  if v_run.status <> 'running'
     or v_run.claim_token is distinct from p_claim_token
     or v_run.attempt_number <> p_attempt_number then
    raise exception '[CONFLICT] Stale or invalid claim token/attempt for analysis run %.', p_run_id;
  end if;

  if v_run.reanalysis_mode = 'supersede_pending' then
    v_superseded_ids := public.supersede_pending_requirements(v_run.project_id, p_run_id);
  end if;

  select coalesce(
    max(
      case
        when r.code ~ '^REQ-[0-9]+$'
          then (substring(r.code from '^REQ-([0-9]+)$'))::integer
        else 0
      end
    ),
    0
  ) + 1
  into v_next_code_num
  from public.requirements r
  where r.project_id = v_run.project_id;

  -- Insert requirements + validated AI source evidence
  for v_req_elem in select value from jsonb_array_elements(p_requirements)
  loop
    v_req_temp_key := pg_catalog.btrim(coalesce(v_req_elem->>'tempKey', ''));
    if pg_catalog.char_length(v_req_temp_key) not between 1 and 60 then
      raise exception '[VALIDATION_ERROR] Every requirement must define a non-empty tempKey (1..60 chars).';
    end if;

    if v_req_map ? v_req_temp_key then
      raise exception '[VALIDATION_ERROR] Duplicate requirement tempKey "%".', v_req_temp_key;
    end if;

    v_code := case
      when v_next_code_num < 1000
        then 'REQ-' || pg_catalog.lpad(v_next_code_num::text, 3, '0')
      else 'REQ-' || v_next_code_num::text
    end;
    v_next_code_num := v_next_code_num + 1;

    if (v_req_elem->>'classification') = 'confirmed' then
      v_confirmed_count := v_confirmed_count + 1;
    else
      v_unclear_count := v_unclear_count + 1;
    end if;

    v_conflict_id := nullif(pg_catalog.btrim(coalesce(v_req_elem->>'conflictsWithRequirementId', '')), '')::uuid;
    v_conflict_kind := nullif(pg_catalog.btrim(coalesce(v_req_elem->>'conflictKind', '')), '');
    if v_conflict_id is not null then
      v_duplicate_candidate_count := v_duplicate_candidate_count + 1;
    end if;

    insert into public.requirements (
      project_id,
      owner_id,
      code,
      title,
      description,
      category,
      classification,
      approval_status,
      scope_impact,
      time_cost_impact,
      dependency_impact,
      urgency,
      weighted_importance_score,
      priority_band,
      importance_rationale,
      factor_rationales,
      analysis_run_id,
      ambiguity_notes,
      conflicts_with_requirement_id,
      conflict_kind,
      conflict_note
    )
    values (
      v_run.project_id,
      v_user_id,
      v_code,
      pg_catalog.btrim(coalesce(v_req_elem->>'title', '')),
      pg_catalog.btrim(coalesce(v_req_elem->>'description', '')),
      v_req_elem->>'category',
      v_req_elem->>'classification',
      'pending',
      ((v_req_elem->'importanceFactors'->>'scopeImpact'))::numeric,
      ((v_req_elem->'importanceFactors'->>'timeCostImpact'))::numeric,
      ((v_req_elem->'importanceFactors'->>'dependencyImpact'))::numeric,
      ((v_req_elem->'importanceFactors'->>'urgency'))::numeric,
      (v_req_elem->>'weightedScore')::numeric,
      v_req_elem->>'priorityBand',
      v_req_elem->>'importanceRationale',
      v_req_elem->'factorRationales',
      p_run_id,
      v_req_elem->>'ambiguityNotes',
      v_conflict_id,
      v_conflict_kind,
      nullif(pg_catalog.btrim(coalesce(v_req_elem->>'conflictNote', '')), '')
    )
    returning id into v_req_id;

    v_created_req_ids := array_append(v_created_req_ids, v_req_id);
    v_req_map := jsonb_set(v_req_map, array[v_req_temp_key], to_jsonb(v_req_id::text), true);

    if jsonb_typeof(v_req_elem->'evidence') <> 'array' or jsonb_array_length(v_req_elem->'evidence') = 0 then
      raise exception '[VALIDATION_ERROR] Requirement % ("%") must cite at least one source evidence item.', v_code, v_req_temp_key;
    end if;

    for v_ev_elem in select value from jsonb_array_elements(v_req_elem->'evidence')
    loop
      v_ev_run_id_raw := nullif(pg_catalog.btrim(coalesce(v_ev_elem->>'analysisRunId', '')), '');
      if v_ev_run_id_raw is not null and v_ev_run_id_raw::uuid <> p_run_id then
        raise exception '[VALIDATION_ERROR] Evidence item on requirement "%" cites mismatched analysisRunId "%".', v_req_temp_key, v_ev_run_id_raw;
      end if;

      if nullif(pg_catalog.btrim(coalesce(v_ev_elem->>'analysisRunSourceId', '')), '') is null then
        raise exception '[VALIDATION_ERROR] Evidence item on requirement "%" is missing analysisRunSourceId.', v_req_temp_key;
      end if;
      v_ev_run_source_id := (pg_catalog.btrim(v_ev_elem->>'analysisRunSourceId'))::uuid;

      v_ev_temp_key := nullif(pg_catalog.btrim(coalesce(v_ev_elem->>'sourceTempKey', '')), '');
      if v_ev_temp_key is null then
        raise exception '[VALIDATION_ERROR] Evidence item on requirement "%" is missing sourceTempKey.', v_req_temp_key;
      end if;

      -- Resolve authoritative analysis_run_sources snapshot for this run & owner
      select ars.*
      into v_ars
      from public.analysis_run_sources ars
      where ars.id = v_ev_run_source_id
        and ars.analysis_run_id = p_run_id
        and ars.project_id = v_run.project_id
        and ars.owner_id = v_user_id;

      if not found then
        raise exception '[VALIDATION_ERROR] Evidence item on requirement "%" references invalid analysisRunSourceId "%".', v_req_temp_key, v_ev_run_source_id;
      end if;

      if v_ars.source_temp_key <> v_ev_temp_key then
        raise exception '[VALIDATION_ERROR] Evidence sourceTempKey "%" does not match analysis_run_sources slot "%".', v_ev_temp_key, v_ars.source_temp_key;
      end if;

      v_ev_project_source_raw := nullif(pg_catalog.btrim(coalesce(v_ev_elem->>'projectSourceId', '')), '');
      if v_ev_project_source_raw is not null and v_ev_project_source_raw::uuid <> v_ars.project_source_id then
        raise exception '[VALIDATION_ERROR] Evidence projectSourceId "%" does not match source snapshot "%".', v_ev_project_source_raw, v_ars.project_source_id;
      end if;

      v_ev_source_type := nullif(pg_catalog.btrim(coalesce(v_ev_elem->>'sourceType', '')), '');
      if v_ev_source_type is not null and v_ev_source_type <> v_ars.source_type then
        raise exception '[VALIDATION_ERROR] Evidence sourceType "%" does not match source snapshot "%".', v_ev_source_type, v_ars.source_type;
      end if;

      v_ev_source_label := nullif(pg_catalog.btrim(coalesce(v_ev_elem->>'sourceLabel', '')), '');
      if v_ev_source_label is not null and pg_catalog.lower(v_ev_source_label) <> pg_catalog.lower(v_ars.source_label) then
        raise exception '[VALIDATION_ERROR] Evidence sourceLabel "%" does not match source snapshot "%".', v_ev_source_label, v_ars.source_label;
      end if;

      -- Authoritatively write snapshot source metadata (source_type, source_label, project_source_id) from v_ars
      insert into public.requirement_evidence (
        requirement_id,
        project_id,
        owner_id,
        source_type,
        source_label,
        excerpt,
        location_hint,
        confidence_note,
        analysis_run_id,
        analysis_run_source_id,
        source_temp_key,
        project_source_id,
        clarification_response_id,
        start_offset,
        end_offset
      )
      values (
        v_req_id,
        v_run.project_id,
        v_user_id,
        v_ars.source_type,
        v_ars.source_label,
        pg_catalog.btrim(coalesce(v_ev_elem->>'excerpt', '')),
        v_ev_elem->>'locationHint',
        v_ev_elem->>'confidenceNote',
        p_run_id,
        v_ars.id,
        v_ars.source_temp_key,
        v_ars.project_source_id,
        null,
        nullif(pg_catalog.btrim(coalesce(v_ev_elem->>'startOffset', '')), '')::integer,
        nullif(pg_catalog.btrim(coalesce(v_ev_elem->>'endOffset', '')), '')::integer
      );
    end loop;
  end loop;

  -- Insert missing_information + fail-closed temporary requirement key resolution
  if p_missing_decisions is not null then
    for v_gap_elem in select value from jsonb_array_elements(p_missing_decisions)
    loop
      v_gap_temp_key := pg_catalog.btrim(coalesce(v_gap_elem->>'tempKey', ''));
      if pg_catalog.char_length(v_gap_temp_key) not between 1 and 60 then
        raise exception '[VALIDATION_ERROR] Every missing decision must define a non-empty tempKey (1..60 chars).';
      end if;

      if v_gap_map ? v_gap_temp_key then
        raise exception '[VALIDATION_ERROR] Duplicate missing-decision tempKey "%".', v_gap_temp_key;
      end if;

      v_related_ids := '{}'::uuid[];
      if v_gap_elem ? 'relatedRequirementTempKeys' and v_gap_elem->'relatedRequirementTempKeys' is not null then
        if jsonb_typeof(v_gap_elem->'relatedRequirementTempKeys') <> 'array' then
          raise exception '[VALIDATION_ERROR] relatedRequirementTempKeys on missing decision "%" must be an array.', v_gap_temp_key;
        end if;

        for v_rel_key in select value from jsonb_array_elements_text(v_gap_elem->'relatedRequirementTempKeys')
        loop
          v_rel_key := pg_catalog.btrim(coalesce(v_rel_key, ''));
          if pg_catalog.char_length(v_rel_key) = 0 or not (v_req_map ? v_rel_key) then
            raise exception '[VALIDATION_ERROR] Missing decision "%" references unresolved requirement tempKey "%".', v_gap_temp_key, v_rel_key;
          end if;

          v_rel_id := (v_req_map->>v_rel_key)::uuid;
          if not (v_rel_id = any(v_related_ids)) then
            v_related_ids := array_append(v_related_ids, v_rel_id);
          end if;
        end loop;
      end if;

      insert into public.missing_information (
        project_id,
        owner_id,
        title,
        description,
        impact_summary,
        severity,
        status,
        related_requirement_ids,
        analysis_run_id,
        suggested_question
      )
      values (
        v_run.project_id,
        v_user_id,
        v_gap_elem->>'title',
        v_gap_elem->>'description',
        v_gap_elem->>'impactSummary',
        v_gap_elem->>'severity',
        'open',
        v_related_ids,
        p_run_id,
        v_gap_elem->>'suggestedQuestion'
      )
      returning id into v_gap_id;

      v_created_gap_ids := array_append(v_created_gap_ids, v_gap_id);
      v_gap_map := jsonb_set(v_gap_map, array[v_gap_temp_key], to_jsonb(v_gap_id::text), true);

      insert into public.missing_information_requirements (
        missing_info_id,
        requirement_id,
        project_id,
        owner_id
      )
      select
        v_gap_id,
        rid,
        v_run.project_id,
        v_user_id
      from unnest(v_related_ids) as rid
      on conflict (missing_info_id, requirement_id) do nothing;
    end loop;
  end if;

  -- Insert draft clarification_questions + fail-closed reference validation
  if p_clarification_questions is not null then
    for v_clar_elem in select value from jsonb_array_elements(p_clarification_questions)
    loop
      v_clar_temp_key := pg_catalog.btrim(coalesce(v_clar_elem->>'tempKey', ''));
      if pg_catalog.char_length(v_clar_temp_key) not between 1 and 60 then
        raise exception '[VALIDATION_ERROR] Every clarification question must define a non-empty tempKey (1..60 chars).';
      end if;

      if v_clar_temp_key = any(v_seen_clar_keys) then
        raise exception '[VALIDATION_ERROR] Duplicate clarification tempKey "%".', v_clar_temp_key;
      end if;
      v_seen_clar_keys := array_append(v_seen_clar_keys, v_clar_temp_key);

      v_target_gap_id := null;
      if (v_clar_elem ? 'targetMissingDecisionTempKey')
         and (v_clar_elem->'targetMissingDecisionTempKey') is not null
         and jsonb_typeof(v_clar_elem->'targetMissingDecisionTempKey') <> 'null' then
        v_target_gap_key := pg_catalog.btrim(coalesce(v_clar_elem->>'targetMissingDecisionTempKey', ''));
        if pg_catalog.char_length(v_target_gap_key) = 0 or not (v_gap_map ? v_target_gap_key) then
          raise exception '[VALIDATION_ERROR] Clarification "%" references unresolved targetMissingDecisionTempKey "%".', v_clar_temp_key, v_target_gap_key;
        end if;
        v_target_gap_id := (v_gap_map->>v_target_gap_key)::uuid;
      end if;

      v_target_req_id := null;
      if (v_clar_elem ? 'targetRequirementTempKey')
         and (v_clar_elem->'targetRequirementTempKey') is not null
         and jsonb_typeof(v_clar_elem->'targetRequirementTempKey') <> 'null' then
        v_target_req_key := pg_catalog.btrim(coalesce(v_clar_elem->>'targetRequirementTempKey', ''));
        if pg_catalog.char_length(v_target_req_key) = 0 or not (v_req_map ? v_target_req_key) then
          raise exception '[VALIDATION_ERROR] Clarification "%" references unresolved targetRequirementTempKey "%".', v_clar_temp_key, v_target_req_key;
        end if;
        v_target_req_id := (v_req_map->>v_target_req_key)::uuid;
      end if;

      insert into public.clarification_questions (
        project_id,
        owner_id,
        missing_info_id,
        requirement_id,
        associated_requirement_ids,
        analysis_run_id,
        question,
        context,
        recipient_role,
        status
      )
      values (
        v_run.project_id,
        v_user_id,
        v_target_gap_id,
        v_target_req_id,
        case when v_target_req_id is not null then array[v_target_req_id] else '{}'::uuid[] end,
        p_run_id,
        v_clar_elem->>'question',
        coalesce(v_clar_elem->>'context', ''),
        v_clar_elem->>'recipientRole',
        'draft'
      )
      returning id into v_clar_id;

      v_created_clar_ids := array_append(v_created_clar_ids, v_clar_id);
    end loop;
  end if;

  if v_project.status in ('draft', 'analyzing', 'ready') then
    update public.projects
    set status = 'in_review'
    where id = v_run.project_id;
  end if;

  v_run_summary := jsonb_build_object(
    'runId', p_run_id,
    'projectId', v_run.project_id,
    'reanalysisMode', v_run.reanalysis_mode,
    'status', 'completed',
    'confirmedCount', v_confirmed_count,
    'unclearCount', v_unclear_count,
    'missingInfoCount', coalesce(array_length(v_created_gap_ids, 1), 0),
    'clarificationQuestionCount', coalesce(array_length(v_created_clar_ids, 1), 0),
    'supersededCount', coalesce(array_length(v_superseded_ids, 1), 0),
    'duplicateCandidateCount', v_duplicate_candidate_count
  );

  update public.analysis_runs
  set status = 'completed',
      claim_token = null,
      lease_expires_at = null,
      analysis_summary = v_trimmed_summary,
      result_summary = v_run_summary,
      completed_at = v_now
  where id = p_run_id;

  return jsonb_build_object(
    'analysisRun', jsonb_build_object(
      'id', p_run_id,
      'projectId', v_run.project_id,
      'status', 'completed',
      'attemptNumber', v_run.attempt_number,
      'reanalysisMode', v_run.reanalysis_mode,
      'analysisSummary', v_trimmed_summary,
      'resultSummary', v_run_summary,
      'completedAt', v_now
    ),
    'persisted', jsonb_build_object(
      'requirementIds', v_created_req_ids,
      'missingInfoIds', v_created_gap_ids,
      'clarificationQuestionIds', v_created_clar_ids,
      'supersededRequirementIds', v_superseded_ids
    ),
    'tempKeyMap', jsonb_build_object(
      'requirements', v_req_map,
      'missingDecisions', v_gap_map
    )
  );
end;
$$;

-- H2: Apply canonical projects -> analysis_runs lock order to fail_analysis_run()
create or replace function public.fail_analysis_run(
  p_run_id uuid,
  p_claim_token uuid,
  p_attempt_number integer,
  p_error_code text,
  p_error_message text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := timezone('utc', pg_catalog.now());
  v_project_id uuid;
  v_run public.analysis_runs%rowtype;
  v_has_completed boolean;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  select ar.project_id
  into v_project_id
  from public.analysis_runs ar
  where ar.id = p_run_id
    and ar.owner_id = v_user_id;

  if v_project_id is null then
    return false;
  end if;

  -- Lock projects FIRST to prevent deadlock inversion with claim_analysis_run()
  perform 1
  from public.projects p
  where p.id = v_project_id
    and p.owner_id = v_user_id
  for update;

  if not found then
    return false;
  end if;

  select ar.*
  into v_run
  from public.analysis_runs ar
  where ar.id = p_run_id
    and ar.project_id = v_project_id
    and ar.owner_id = v_user_id
  for update;

  if not found then
    return false;
  end if;

  if v_run.status <> 'running'
     or v_run.claim_token is distinct from p_claim_token
     or v_run.attempt_number <> p_attempt_number then
    return false;
  end if;

  update public.analysis_runs
  set status = 'failed',
      claim_token = null,
      lease_expires_at = null,
      error_code = nullif(pg_catalog.btrim(coalesce(p_error_code, '')), ''),
      error_message = pg_catalog.left(pg_catalog.btrim(coalesce(p_error_message, '')), 300),
      completed_at = v_now
  where id = p_run_id;

  select exists(
    select 1
    from public.analysis_runs ar2
    where ar2.project_id = v_run.project_id
      and ar2.status = 'completed'
  )
  into v_has_completed;

  if not v_has_completed then
    update public.projects
    set status = 'draft'
    where id = v_run.project_id
      and status = 'analyzing';
  end if;

  return true;
end;
$$;

-- ============================================================================
-- 7. H5, M3, L1: Remediation for review_requirement_approval() &
--    review_clarification_response_atomic() + Controlled Requirement/Evidence RPCs
-- ============================================================================

-- L1: Preserve existing reviewer_notes when omitted/null unless p_clear_notes is explicitly true
drop function if exists public.review_requirement_approval(uuid, text, text);

create or replace function public.review_requirement_approval(
  p_requirement_id uuid,
  p_approval_status text,
  p_reviewer_notes text default null,
  p_clear_notes boolean default false
)
returns public.requirements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := timezone('utc', pg_catalog.now());
  v_req public.requirements%rowtype;
  v_trimmed_notes text := nullif(pg_catalog.btrim(coalesce(p_reviewer_notes, '')), '');
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  if p_approval_status not in ('approved', 'rejected', 'needs_revision') then
    raise exception '[VALIDATION_ERROR] approvalStatus must be approved, rejected, or needs_revision.';
  end if;

  select r.*
  into v_req
  from public.requirements r
  where r.id = p_requirement_id
    and r.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Requirement was not found.' using errcode = 'P0002';
  end if;

  if v_req.approval_status = 'superseded' then
    raise exception '[CONFLICT] Superseded requirements cannot receive approval decisions.';
  end if;

  update public.requirements
  set approval_status = p_approval_status,
      reviewer_notes = case
        when coalesce(p_clear_notes, false) then null
        when v_trimmed_notes is not null then v_trimmed_notes
        else reviewer_notes
      end,
      approved_by = case when p_approval_status = 'approved' then v_user_id else null end,
      approved_at = case when p_approval_status = 'approved' then v_now else null end
  where id = p_requirement_id
  returning * into v_req;

  return v_req;
end;
$$;

-- H3: Controlled manual client-instruction requirement creation RPC (always starts 'pending')
create or replace function public.create_requirement_with_evidence(
  p_project_id uuid,
  p_title text,
  p_description text,
  p_category text,
  p_classification text,
  p_scope_impact numeric,
  p_time_cost_impact numeric,
  p_dependency_impact numeric,
  p_urgency numeric,
  p_weighted_importance_score numeric,
  p_priority_band text,
  p_importance_rationale text default null,
  p_factor_rationales jsonb default null,
  p_ambiguity_notes text default null,
  p_evidence jsonb default '[]'::jsonb
)
returns public.requirements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_project public.projects%rowtype;
  v_next_code_num integer;
  v_code text;
  v_req public.requirements%rowtype;
  v_ev_elem jsonb;
  v_ev_type text;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  if pg_catalog.char_length(pg_catalog.btrim(coalesce(p_title, ''))) not between 1 and 200 then
    raise exception '[VALIDATION_ERROR] Requirement title must be between 1 and 200 characters.';
  end if;

  if pg_catalog.char_length(pg_catalog.btrim(coalesce(p_description, ''))) not between 1 and 4000 then
    raise exception '[VALIDATION_ERROR] Requirement description must be between 1 and 4000 characters.';
  end if;

  if jsonb_typeof(coalesce(p_evidence, '[]'::jsonb)) <> 'array' then
    raise exception '[VALIDATION_ERROR] p_evidence must be a JSON array.';
  end if;

  select p.*
  into v_project
  from public.projects p
  where p.id = p_project_id
    and p.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Project was not found.' using errcode = 'P0002';
  end if;

  if v_project.status = 'archived' then
    raise exception '[CONFLICT] Cannot create requirements in an archived project.';
  end if;

  select coalesce(
    max(
      case
        when r.code ~ '^REQ-[0-9]+$'
          then (substring(r.code from '^REQ-([0-9]+)$'))::integer
        else 0
      end
    ),
    0
  ) + 1
  into v_next_code_num
  from public.requirements r
  where r.project_id = p_project_id;

  v_code := case
    when v_next_code_num < 1000
      then 'REQ-' || pg_catalog.lpad(v_next_code_num::text, 3, '0')
    else 'REQ-' || v_next_code_num::text
  end;

  insert into public.requirements (
    project_id,
    owner_id,
    code,
    title,
    description,
    category,
    classification,
    approval_status,
    scope_impact,
    time_cost_impact,
    dependency_impact,
    urgency,
    weighted_importance_score,
    priority_band,
    importance_rationale,
    factor_rationales,
    ambiguity_notes
  )
  values (
    p_project_id,
    v_user_id,
    v_code,
    pg_catalog.btrim(p_title),
    pg_catalog.btrim(p_description),
    p_category,
    p_classification,
    'pending',
    p_scope_impact,
    p_time_cost_impact,
    p_dependency_impact,
    p_urgency,
    p_weighted_importance_score,
    p_priority_band,
    nullif(pg_catalog.btrim(coalesce(p_importance_rationale, '')), ''),
    p_factor_rationales,
    nullif(pg_catalog.btrim(coalesce(p_ambiguity_notes, '')), '')
  )
  returning * into v_req;

  for v_ev_elem in select value from jsonb_array_elements(coalesce(p_evidence, '[]'::jsonb))
  loop
    v_ev_type := pg_catalog.btrim(coalesce(v_ev_elem->>'sourceType', ''));
    if v_ev_type not in ('transcript', 'document', 'email', 'note') then
      raise exception '[VALIDATION_ERROR] Manual requirement evidence only permits client-instruction sourceType (transcript, document, email, note).';
    end if;

    insert into public.requirement_evidence (
      requirement_id,
      project_id,
      owner_id,
      source_type,
      source_label,
      excerpt,
      location_hint,
      confidence_note,
      analysis_run_id,
      analysis_run_source_id,
      source_temp_key,
      project_source_id,
      clarification_response_id
    )
    values (
      v_req.id,
      p_project_id,
      v_user_id,
      v_ev_type,
      pg_catalog.btrim(coalesce(v_ev_elem->>'sourceLabel', '')),
      pg_catalog.btrim(coalesce(v_ev_elem->>'excerpt', '')),
      nullif(pg_catalog.btrim(coalesce(v_ev_elem->>'locationHint', '')), ''),
      nullif(pg_catalog.btrim(coalesce(v_ev_elem->>'confidenceNote', '')), ''),
      null,
      null,
      null,
      null,
      null
    );
  end loop;

  return v_req;
end;
$$;

-- H3: Controlled requirement detail editor (material edits trigger approved -> pending reset)
create or replace function public.update_requirement_details(
  p_requirement_id uuid,
  p_title text default null,
  p_description text default null,
  p_category text default null,
  p_classification text default null,
  p_scope_impact numeric default null,
  p_time_cost_impact numeric default null,
  p_dependency_impact numeric default null,
  p_urgency numeric default null,
  p_weighted_importance_score numeric default null,
  p_priority_band text default null,
  p_importance_rationale text default null,
  p_factor_rationales jsonb default null,
  p_ambiguity_notes text default null
)
returns public.requirements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_req public.requirements%rowtype;
  v_next_title text;
  v_next_desc text;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  select r.*
  into v_req
  from public.requirements r
  where r.id = p_requirement_id
    and r.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Requirement was not found.' using errcode = 'P0002';
  end if;

  if v_req.approval_status = 'superseded' then
    raise exception '[CONFLICT] Superseded requirements cannot be edited.';
  end if;

  v_next_title := case when p_title is not null then pg_catalog.btrim(p_title) else v_req.title end;
  v_next_desc := case when p_description is not null then pg_catalog.btrim(p_description) else v_req.description end;

  if pg_catalog.char_length(v_next_title) not between 1 and 200 then
    raise exception '[VALIDATION_ERROR] Requirement title must be between 1 and 200 characters.';
  end if;

  if pg_catalog.char_length(v_next_desc) not between 1 and 4000 then
    raise exception '[VALIDATION_ERROR] Requirement description must be between 1 and 4000 characters.';
  end if;

  update public.requirements
  set title = v_next_title,
      description = v_next_desc,
      category = coalesce(p_category, category),
      classification = coalesce(p_classification, classification),
      scope_impact = coalesce(p_scope_impact, scope_impact),
      time_cost_impact = coalesce(p_time_cost_impact, time_cost_impact),
      dependency_impact = coalesce(p_dependency_impact, dependency_impact),
      urgency = coalesce(p_urgency, urgency),
      weighted_importance_score = coalesce(p_weighted_importance_score, weighted_importance_score),
      priority_band = coalesce(p_priority_band, priority_band),
      importance_rationale = coalesce(p_importance_rationale, importance_rationale),
      factor_rationales = coalesce(p_factor_rationales, factor_rationales),
      ambiguity_notes = coalesce(p_ambiguity_notes, ambiguity_notes)
  where id = p_requirement_id
  returning * into v_req;

  return v_req;
end;
$$;

-- H3: Controlled client-instruction evidence attachment RPC
create or replace function public.add_client_instruction_evidence(
  p_requirement_id uuid,
  p_source_type text,
  p_source_label text,
  p_excerpt text,
  p_location_hint text default null,
  p_confidence_note text default null
)
returns public.requirement_evidence
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_req public.requirements%rowtype;
  v_ev public.requirement_evidence%rowtype;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  if p_source_type not in ('transcript', 'document', 'email', 'note') then
    raise exception '[VALIDATION_ERROR] Client-instruction evidence only permits transcript, document, email, or note.';
  end if;

  select r.*
  into v_req
  from public.requirements r
  where r.id = p_requirement_id
    and r.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Requirement was not found.' using errcode = 'P0002';
  end if;

  if v_req.approval_status = 'superseded' then
    raise exception '[CONFLICT] Cannot add evidence to a superseded requirement.';
  end if;

  insert into public.requirement_evidence (
    requirement_id,
    project_id,
    owner_id,
    source_type,
    source_label,
    excerpt,
    location_hint,
    confidence_note,
    analysis_run_id,
    analysis_run_source_id,
    source_temp_key,
    project_source_id,
    clarification_response_id
  )
  values (
    v_req.id,
    v_req.project_id,
    v_user_id,
    p_source_type,
    pg_catalog.btrim(coalesce(p_source_label, '')),
    pg_catalog.btrim(coalesce(p_excerpt, '')),
    nullif(pg_catalog.btrim(coalesce(p_location_hint, '')), ''),
    nullif(pg_catalog.btrim(coalesce(p_confidence_note, '')), ''),
    null,
    null,
    null,
    null,
    null
  )
  returning * into v_ev;

  return v_ev;
end;
$$;

-- H5 & M3 & L1: Remediated atomic clarification review RPC
create or replace function public.review_clarification_response_atomic(
  p_response_id uuid,
  p_review_status text,
  p_review_notes text default null,
  p_evidence_target_requirement_ids uuid[] default '{}'::uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := timezone('utc', pg_catalog.now());
  v_project_id uuid;
  v_response public.clarification_responses%rowtype;
  v_question public.clarification_questions%rowtype;
  v_sorted_unique_targets uuid[] := '{}'::uuid[];
  v_existing_sorted_targets uuid[] := '{}'::uuid[];
  v_existing_evidence_ids uuid[] := '{}'::uuid[];
  v_target_id uuid;
  v_target_req public.requirements%rowtype;
  v_evidence_id uuid;
  v_attached_evidence_ids uuid[] := '{}'::uuid[];
  v_trimmed_notes text := nullif(pg_catalog.btrim(coalesce(p_review_notes, '')), '');
  v_source_label text;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  if p_review_status not in ('approved', 'rejected', 'needs_followup') then
    raise exception '[VALIDATION_ERROR] Invalid clarification reviewStatus: %.', p_review_status;
  end if;

  if p_evidence_target_requirement_ids is not null
     and array_position(p_evidence_target_requirement_ids, null) is not null then
    raise exception '[VALIDATION_ERROR] evidenceTargetRequirementIds cannot contain NULL values.';
  end if;

  if p_review_status <> 'approved'
     and coalesce(array_length(p_evidence_target_requirement_ids, 1), 0) > 0 then
    raise exception '[VALIDATION_ERROR] Evidence target requirements may only be selected when reviewStatus is approved.';
  end if;

  -- Lock parent projects -> clarification_responses -> clarification_questions consistently
  select cr.project_id
  into v_project_id
  from public.clarification_responses cr
  where cr.id = p_response_id
    and cr.owner_id = v_user_id;

  if v_project_id is null then
    raise exception '[NOT_FOUND] Clarification response was not found.' using errcode = 'P0002';
  end if;

  perform 1
  from public.projects p
  where p.id = v_project_id
    and p.owner_id = v_user_id
  for update;

  select cr.*
  into v_response
  from public.clarification_responses cr
  where cr.id = p_response_id
    and cr.project_id = v_project_id
    and cr.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Clarification response was not found.' using errcode = 'P0002';
  end if;

  select cq.*
  into v_question
  from public.clarification_questions cq
  where cq.id = v_response.question_id
    and cq.project_id = v_response.project_id
    and cq.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Parent clarification question was not found.' using errcode = 'P0002';
  end if;

  -- Deduplicate & deterministically sort explicit target IDs to prevent reverse-order deadlocks
  if p_review_status = 'approved' and coalesce(array_length(p_evidence_target_requirement_ids, 1), 0) > 0 then
    select coalesce(array_agg(distinct tid order by tid), '{}'::uuid[])
    into v_sorted_unique_targets
    from unnest(p_evidence_target_requirement_ids) as tid;
  end if;

  -- H5: Terminal decision protection & predictable idempotent repeat handling
  if v_response.review_status in ('approved', 'rejected') then
    if v_response.review_status <> p_review_status then
      raise exception '[CONFLICT] Clarification response % already has terminal status "%" and cannot transition to "%".',
        v_response.id, v_response.review_status, p_review_status;
    end if;

    select coalesce(array_agg(distinct tid order by tid), '{}'::uuid[])
    into v_existing_sorted_targets
    from unnest(v_response.evidence_target_requirement_ids) as tid;

    if v_existing_sorted_targets <> v_sorted_unique_targets
       or (v_trimmed_notes is distinct from v_response.review_notes) then
      raise exception '[CONFLICT] Clarification response % has already been finalized and cannot be modified.', v_response.id;
    end if;

    select coalesce(array_agg(re.id order by re.id), '{}'::uuid[])
    into v_existing_evidence_ids
    from public.requirement_evidence re
    where re.clarification_response_id = v_response.id;

    return jsonb_build_object(
      'replayed', true,
      'responseId', v_response.id,
      'questionId', v_response.question_id,
      'reviewStatus', v_response.review_status,
      'reviewedBy', v_response.reviewed_by,
      'reviewedAt', v_response.reviewed_at,
      'evidenceTargetRequirementIds', v_response.evidence_target_requirement_ids,
      'attachedEvidenceIds', v_existing_evidence_ids
    );
  end if;

  update public.clarification_responses
  set review_status = p_review_status,
      reviewed_by = v_user_id,
      reviewed_at = v_now,
      review_notes = coalesce(v_trimmed_notes, review_notes),
      evidence_target_requirement_ids = v_sorted_unique_targets
  where id = p_response_id
  returning * into v_response;

  update public.clarification_questions
  set status = case
    when p_review_status = 'approved' then 'accepted'
    when p_review_status = 'rejected' then 'rejected'
    else 'sent'
  end
  where id = v_question.id;

  if p_review_status = 'approved' then
    if v_question.missing_info_id is not null then
      perform 1
      from public.missing_information mi
      where mi.id = v_question.missing_info_id
        and mi.project_id = v_response.project_id
        and mi.owner_id = v_user_id
      for update;

      update public.missing_information
      set status = 'resolved',
          resolution_note = coalesce(
            v_trimmed_notes,
            pg_catalog.left(pg_catalog.btrim(v_response.response_text), 500)
          ),
          resolved_at = v_now
      where id = v_question.missing_info_id
        and project_id = v_response.project_id
        and owner_id = v_user_id;
    end if;

    v_source_label := case
      when nullif(pg_catalog.btrim(coalesce(v_response.responder_name, '')), '') is not null
        then pg_catalog.left('Clarification from ' || pg_catalog.btrim(v_response.responder_name), 160)
      else 'Developer-Approved Clarification Response'
    end;

    -- Attach ONLY to explicitly selected, sorted target requirements; reject superseded & rejected
    foreach v_target_id in array v_sorted_unique_targets
    loop
      select r.*
      into v_target_req
      from public.requirements r
      where r.id = v_target_id
        and r.project_id = v_response.project_id
        and r.owner_id = v_user_id
      for update;

      if not found then
        raise exception '[NOT_FOUND] Target requirement % was not found in project.', v_target_id using errcode = 'P0002';
      end if;

      if v_target_req.approval_status in ('superseded', 'rejected') then
        raise exception '[CONFLICT] Cannot attach clarification evidence to % requirement %.', v_target_req.approval_status, v_target_id;
      end if;

      insert into public.requirement_evidence (
        requirement_id,
        project_id,
        owner_id,
        source_type,
        source_label,
        excerpt,
        location_hint,
        confidence_note,
        clarification_response_id
      )
      values (
        v_target_id,
        v_response.project_id,
        v_user_id,
        'clarification',
        v_source_label,
        pg_catalog.left(pg_catalog.btrim(v_response.response_text), 2000),
        null,
        coalesce(
          v_trimmed_notes,
          'Developer-approved stakeholder clarification response'
        ),
        p_response_id
      )
      on conflict (clarification_response_id, requirement_id)
      where clarification_response_id is not null
      do nothing
      returning id into v_evidence_id;

      if v_evidence_id is not null then
        v_attached_evidence_ids := array_append(v_attached_evidence_ids, v_evidence_id);
      end if;
    end loop;
  end if;

  return jsonb_build_object(
    'replayed', false,
    'responseId', v_response.id,
    'questionId', v_response.question_id,
    'reviewStatus', v_response.review_status,
    'reviewedBy', v_response.reviewed_by,
    'reviewedAt', v_response.reviewed_at,
    'evidenceTargetRequirementIds', v_response.evidence_target_requirement_ids,
    'attachedEvidenceIds', v_attached_evidence_ids
  );
end;
$$;

-- ============================================================================
-- 8. Explicit RPC Privilege Grants
-- ============================================================================

revoke all on function public.review_requirement_approval(uuid, text, text, boolean) from public, anon;
grant execute on function public.review_requirement_approval(uuid, text, text, boolean) to authenticated;

revoke all on function public.create_requirement_with_evidence(uuid, text, text, text, text, numeric, numeric, numeric, numeric, numeric, text, text, jsonb, text, jsonb) from public, anon;
grant execute on function public.create_requirement_with_evidence(uuid, text, text, text, text, numeric, numeric, numeric, numeric, numeric, text, text, jsonb, text, jsonb) to authenticated;

revoke all on function public.update_requirement_details(uuid, text, text, text, text, numeric, numeric, numeric, numeric, numeric, text, text, jsonb, text) from public, anon;
grant execute on function public.update_requirement_details(uuid, text, text, text, text, numeric, numeric, numeric, numeric, numeric, text, text, jsonb, text) to authenticated;

revoke all on function public.add_client_instruction_evidence(uuid, text, text, text, text, text) from public, anon;
grant execute on function public.add_client_instruction_evidence(uuid, text, text, text, text, text) to authenticated;

revoke all on function public.claim_analysis_run(uuid, text, text, text, text, jsonb, jsonb, integer) from public, anon;
grant execute on function public.claim_analysis_run(uuid, text, text, text, text, jsonb, jsonb, integer) to authenticated;

revoke all on function public.renew_analysis_run_lease(uuid, uuid, integer, integer) from public, anon;
grant execute on function public.renew_analysis_run_lease(uuid, uuid, integer, integer) to authenticated;

revoke all on function public.complete_analysis_run_persistence(uuid, uuid, integer, text, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.complete_analysis_run_persistence(uuid, uuid, integer, text, jsonb, jsonb, jsonb) to authenticated;

revoke all on function public.fail_analysis_run(uuid, uuid, integer, text, text) from public, anon;
grant execute on function public.fail_analysis_run(uuid, uuid, integer, text, text) to authenticated;

revoke all on function public.review_clarification_response_atomic(uuid, text, text, uuid[]) from public, anon;
grant execute on function public.review_clarification_response_atomic(uuid, text, text, uuid[]) to authenticated;

revoke all on function public.record_readiness_assessment(uuid, numeric, text, boolean, jsonb, jsonb, timestamptz) from public, anon;
grant execute on function public.record_readiness_assessment(uuid, numeric, text, boolean, jsonb, jsonb, timestamptz) to authenticated;

revoke all on function public.create_requirement_brief_version(uuid, text, text, jsonb, uuid[], uuid[], text) from public, anon;
grant execute on function public.create_requirement_brief_version(uuid, text, text, jsonb, uuid[], uuid[], text) to authenticated;

revoke all on function public.update_requirement_brief_section(uuid, text, text, text, text) from public, anon;
grant execute on function public.update_requirement_brief_section(uuid, text, text, text, text) to authenticated;
