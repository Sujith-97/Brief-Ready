-- BriefReady Migration 000012: Backend Integrity, Archival Locks, Atomic Readiness Regression & 0-100 Importance Scale
-- Append-only remediation migration preserving migrations 000001..000011 untouched.
--
-- Fixes & Hardening:
--   1. Widens requirement importance factors/weighted score and checklist task importance_score
--      from numeric(4,2) [0..10] to numeric(5,2) [0..100] and rescales pre-existing 0..10 rows once.
--   2. Adds defense-in-depth triggers preventing mutations on archived projects and direct-DML
--      child tables, plus atomic clarification_questions status sync on response insert.
--   3. Hardens record_readiness_assessment() to reject archived projects and atomically demote
--      regressed 'ready' projects to 'in_review' inside the same transaction.
--   4. Hardens create_requirement_brief_version(), review_requirement_approval(),
--      update_requirement_details(), add_client_instruction_evidence(), and
--      review_clarification_response_atomic() with canonical parent projects FOR UPDATE locking
--      and explicit archived-project [CONFLICT] rejection.

-- ============================================================================
-- 1. Migrate Importance Factor & Score Columns from 0..10 to 0..100
-- ============================================================================

do $$
declare
  v_constraint record;
  v_dropped_req_legacy_scale boolean := false;
  v_dropped_task_legacy_scale boolean := false;
  v_def text;
begin
  for v_constraint in
    select con.conname, con.oid
    from pg_catalog.pg_constraint con
    join pg_catalog.pg_class rel on rel.oid = con.conrelid
    join pg_catalog.pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'requirements'
      and con.contype = 'c'
      and pg_catalog.pg_get_constraintdef(con.oid) ~* '(scope_impact|time_cost_impact|dependency_impact|urgency|weighted_importance_score)'
  loop
    v_def := pg_catalog.pg_get_constraintdef(v_constraint.oid);
    if v_def ~* '<=\s*\(?\s*10(\.0+)?\b' then
      v_dropped_req_legacy_scale := true;
    end if;
    execute format('alter table public.requirements drop constraint %I', v_constraint.conname);
  end loop;

  for v_constraint in
    select con.conname, con.oid
    from pg_catalog.pg_constraint con
    join pg_catalog.pg_class rel on rel.oid = con.conrelid
    join pg_catalog.pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'checklist_tasks'
      and con.contype = 'c'
      and pg_catalog.pg_get_constraintdef(con.oid) ~* 'importance_score'
  loop
    v_def := pg_catalog.pg_get_constraintdef(v_constraint.oid);
    if v_def ~* '<=\s*\(?\s*10(\.0+)?\b' then
      v_dropped_task_legacy_scale := true;
    end if;
    execute format('alter table public.checklist_tasks drop constraint %I', v_constraint.conname);
  end loop;

  alter table public.requirements
    alter column scope_impact type numeric(5, 2),
    alter column time_cost_impact type numeric(5, 2),
    alter column dependency_impact type numeric(5, 2),
    alter column urgency type numeric(5, 2),
    alter column weighted_importance_score type numeric(5, 2);

  alter table public.checklist_tasks
    alter column importance_score type numeric(5, 2);

  if v_dropped_req_legacy_scale then
    update public.requirements
    set scope_impact = round(scope_impact * 10, 2),
        time_cost_impact = round(time_cost_impact * 10, 2),
        dependency_impact = round(dependency_impact * 10, 2),
        urgency = round(urgency * 10, 2),
        weighted_importance_score = round(weighted_importance_score * 10, 2)
    where scope_impact <= 10
      and time_cost_impact <= 10
      and dependency_impact <= 10
      and urgency <= 10
      and weighted_importance_score <= 10;
  end if;

  if v_dropped_task_legacy_scale then
    update public.checklist_tasks
    set importance_score = round(importance_score * 10, 2)
    where importance_score <= 10;
  end if;
end $$;

alter table public.requirements
  add constraint chk_requirements_scope_impact_range
    check (scope_impact >= 0 and scope_impact <= 100),
  add constraint chk_requirements_time_cost_impact_range
    check (time_cost_impact >= 0 and time_cost_impact <= 100),
  add constraint chk_requirements_dependency_impact_range
    check (dependency_impact >= 0 and dependency_impact <= 100),
  add constraint chk_requirements_urgency_range
    check (urgency >= 0 and urgency <= 100),
  add constraint chk_requirements_weighted_importance_score_range
    check (weighted_importance_score >= 0 and weighted_importance_score <= 100);

alter table public.checklist_tasks
  add constraint chk_checklist_tasks_importance_score_range
    check (importance_score >= 0 and importance_score <= 100);

-- ============================================================================
-- 2. Defense-in-Depth Archival Immutability & Clarification Sync Triggers
-- ============================================================================

create or replace function public.enforce_project_archived_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'archived' then
    raise exception '[CONFLICT] Archived projects are read-only and cannot be modified or unarchived.';
  end if;

  return new;
end;
$$;

alter function public.enforce_project_archived_immutability() owner to postgres;
revoke all on function public.enforce_project_archived_immutability() from public, anon, authenticated, service_role;

drop trigger if exists trg_projects_archived_immutable on public.projects;
create trigger trg_projects_archived_immutable
  before update on public.projects
  for each row execute function public.enforce_project_archived_immutability();

create or replace function public.enforce_child_project_not_archived()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_project_id uuid;
  v_project_status text;
begin
  v_project_id := case when tg_op = 'DELETE' then old.project_id else new.project_id end;

  if tg_op = 'DELETE' and auth.uid() is null then
    return old;
  end if;

  select p.status
  into v_project_status
  from public.projects p
  where p.id = v_project_id;

  if v_project_status = 'archived' then
    raise exception '[CONFLICT] Cannot modify records in an archived project.';
  end if;

  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

alter function public.enforce_child_project_not_archived() owner to postgres;
revoke all on function public.enforce_child_project_not_archived() from public, anon, authenticated, service_role;

drop trigger if exists trg_missing_info_project_not_archived on public.missing_information;
create trigger trg_missing_info_project_not_archived
  before insert or update or delete on public.missing_information
  for each row execute function public.enforce_child_project_not_archived();

drop trigger if exists trg_missing_info_links_project_not_archived on public.missing_information_requirements;
create trigger trg_missing_info_links_project_not_archived
  before insert or update or delete on public.missing_information_requirements
  for each row execute function public.enforce_child_project_not_archived();

drop trigger if exists trg_clarification_questions_project_not_archived on public.clarification_questions;
create trigger trg_clarification_questions_project_not_archived
  before insert or update or delete on public.clarification_questions
  for each row execute function public.enforce_child_project_not_archived();

drop trigger if exists trg_clarification_responses_project_not_archived on public.clarification_responses;
create trigger trg_clarification_responses_project_not_archived
  before insert or update or delete on public.clarification_responses
  for each row execute function public.enforce_child_project_not_archived();

drop trigger if exists trg_checklist_tasks_project_not_archived on public.checklist_tasks;
create trigger trg_checklist_tasks_project_not_archived
  before insert or update or delete on public.checklist_tasks
  for each row execute function public.enforce_child_project_not_archived();

create or replace function public.sync_clarification_question_on_response_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.clarification_questions cq
  set status = 'answered_pending_review'
  where cq.id = new.question_id
    and cq.project_id = new.project_id
    and cq.owner_id = new.owner_id
    and cq.status in ('draft', 'sent');

  return new;
end;
$$;

alter function public.sync_clarification_question_on_response_insert() owner to postgres;
revoke all on function public.sync_clarification_question_on_response_insert() from public, anon, authenticated, service_role;

drop trigger if exists trg_clarification_responses_sync_question on public.clarification_responses;
create trigger trg_clarification_responses_sync_question
  after insert on public.clarification_responses
  for each row execute function public.sync_clarification_question_on_response_insert();

-- ============================================================================
-- 3. Harden record_readiness_assessment(): Archived Guard & Atomic Regression
-- ============================================================================

create or replace function public.record_readiness_assessment(
  p_project_id uuid,
  p_score numeric,
  p_status text,
  p_is_brief_ready boolean,
  p_metrics jsonb,
  p_reasons jsonb,
  p_assessed_at timestamptz default timezone('utc', pg_catalog.now())
)
returns public.readiness_assessments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_project public.projects%rowtype;
  v_assessment public.readiness_assessments%rowtype;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  if p_score is null or p_score < 0 or p_score > 100 then
    raise exception '[VALIDATION_ERROR] Readiness score must be between 0 and 100.';
  end if;

  if p_status not in ('not_ready', 'needs_clarification', 'partially_ready', 'ready') then
    raise exception '[VALIDATION_ERROR] Invalid readiness status: %.', p_status;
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
    raise exception '[CONFLICT] Cannot recalculate or record readiness assessments for an archived project.';
  end if;

  insert into public.readiness_assessments (
    project_id,
    owner_id,
    score,
    status,
    is_brief_ready,
    metrics,
    reasons,
    assessed_at
  )
  values (
    p_project_id,
    v_user_id,
    p_score,
    p_status,
    coalesce(p_is_brief_ready, false),
    coalesce(p_metrics, '{}'::jsonb),
    coalesce(p_reasons, '[]'::jsonb),
    coalesce(p_assessed_at, timezone('utc', pg_catalog.now()))
  )
  returning * into v_assessment;

  -- Never auto-promote to 'ready', and atomically demote a regressed 'ready' project to 'in_review'.
  update public.projects
  set readiness_score = p_score,
      status = case
        when status = 'ready' and not coalesce(p_is_brief_ready, false) then 'in_review'
        else status
      end
  where id = p_project_id
    and owner_id = v_user_id;

  return v_assessment;
end;
$$;

alter function public.record_readiness_assessment(uuid, numeric, text, boolean, jsonb, jsonb, timestamptz) owner to postgres;
revoke all on function public.record_readiness_assessment(uuid, numeric, text, boolean, jsonb, jsonb, timestamptz) from public, anon, service_role;
grant execute on function public.record_readiness_assessment(uuid, numeric, text, boolean, jsonb, jsonb, timestamptz) to authenticated;

-- ============================================================================
-- 4. Harden create_requirement_brief_version(): Archived Guard & Validation
-- ============================================================================

create or replace function public.create_requirement_brief_version(
  p_project_id uuid,
  p_title text,
  p_summary text,
  p_sections jsonb,
  p_approved_requirement_ids uuid[],
  p_unresolved_missing_info_ids uuid[] default '{}'::uuid[],
  p_status text default 'draft'
)
returns public.requirement_briefs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_project public.projects%rowtype;
  v_next_version integer;
  v_req_id uuid;
  v_gap_id uuid;
  v_approved_count integer;
  v_gap_count integer;
  v_unique_approved uuid[] := '{}'::uuid[];
  v_unique_gaps uuid[] := '{}'::uuid[];
  v_trimmed_title text := pg_catalog.btrim(coalesce(p_title, ''));
  v_brief public.requirement_briefs%rowtype;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  if pg_catalog.char_length(v_trimmed_title) not between 1 and 200 then
    raise exception '[VALIDATION_ERROR] Brief title must be between 1 and 200 characters.';
  end if;

  if p_status not in ('draft', 'ready_for_review', 'finalized') then
    raise exception '[VALIDATION_ERROR] Invalid brief status: %.', p_status;
  end if;

  if p_sections is null or pg_catalog.jsonb_typeof(p_sections) <> 'array' then
    raise exception '[VALIDATION_ERROR] Brief sections must be a JSON array.';
  end if;

  if p_approved_requirement_ids is not null
     and array_position(p_approved_requirement_ids, null) is not null then
    raise exception '[VALIDATION_ERROR] approvedRequirementIds cannot contain NULL values.';
  end if;

  if p_unresolved_missing_info_ids is not null
     and array_position(p_unresolved_missing_info_ids, null) is not null then
    raise exception '[VALIDATION_ERROR] unresolvedMissingInfoIds cannot contain NULL values.';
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
    raise exception '[CONFLICT] Cannot generate or modify project briefs for an archived project.';
  end if;

  if coalesce(array_length(p_approved_requirement_ids, 1), 0) > 0 then
    foreach v_req_id in array p_approved_requirement_ids
    loop
      if not (v_req_id = any(v_unique_approved)) then
        v_unique_approved := array_append(v_unique_approved, v_req_id);
      end if;
    end loop;

    select count(*)
    into v_approved_count
    from public.requirements r
    where r.project_id = p_project_id
      and r.owner_id = v_user_id
      and r.approval_status = 'approved'
      and r.id = any(v_unique_approved);

    if v_approved_count <> array_length(v_unique_approved, 1) then
      raise exception '[UNPROCESSABLE_ENTITY] Brief approved_requirement_ids must reference developer-approved requirements in the same project.';
    end if;
  end if;

  if coalesce(array_length(p_unresolved_missing_info_ids, 1), 0) > 0 then
    foreach v_gap_id in array p_unresolved_missing_info_ids
    loop
      if not (v_gap_id = any(v_unique_gaps)) then
        v_unique_gaps := array_append(v_unique_gaps, v_gap_id);
      end if;
    end loop;

    select count(*)
    into v_gap_count
    from public.missing_information mi
    where mi.project_id = p_project_id
      and mi.owner_id = v_user_id
      and mi.id = any(v_unique_gaps);

    if v_gap_count <> array_length(v_unique_gaps, 1) then
      raise exception '[UNPROCESSABLE_ENTITY] Brief unresolved_missing_info_ids must reference missing decisions in the same project.';
    end if;
  end if;

  select coalesce(max(rb.version), 0) + 1
  into v_next_version
  from public.requirement_briefs rb
  where rb.project_id = p_project_id;

  insert into public.requirement_briefs (
    project_id,
    owner_id,
    version,
    status,
    title,
    summary,
    sections,
    approved_requirement_ids,
    unresolved_missing_info_ids
  )
  values (
    p_project_id,
    v_user_id,
    v_next_version,
    p_status,
    v_trimmed_title,
    coalesce(p_summary, ''),
    p_sections,
    v_unique_approved,
    v_unique_gaps
  )
  returning * into v_brief;

  return v_brief;
end;
$$;

alter function public.create_requirement_brief_version(uuid, text, text, jsonb, uuid[], uuid[], text) owner to postgres;
revoke all on function public.create_requirement_brief_version(uuid, text, text, jsonb, uuid[], uuid[], text) from public, anon, service_role;
grant execute on function public.create_requirement_brief_version(uuid, text, text, jsonb, uuid[], uuid[], text) to authenticated;

-- ============================================================================
-- 5. Harden Requirement RPCs: Canonical Parent Project Lock, Archived Guard & 0-100 Bounds
-- ============================================================================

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
  v_project_id uuid;
  v_project public.projects%rowtype;
  v_req public.requirements%rowtype;
  v_trimmed_notes text := nullif(pg_catalog.btrim(coalesce(p_reviewer_notes, '')), '');
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  if p_approval_status not in ('approved', 'rejected', 'needs_revision') then
    raise exception '[VALIDATION_ERROR] approvalStatus must be approved, rejected, or needs_revision.';
  end if;

  select r.project_id
  into v_project_id
  from public.requirements r
  where r.id = p_requirement_id
    and r.owner_id = v_user_id;

  if v_project_id is null then
    raise exception '[NOT_FOUND] Requirement was not found.' using errcode = 'P0002';
  end if;

  -- Canonical lock order: parent projects row strictly before requirements
  select p.*
  into v_project
  from public.projects p
  where p.id = v_project_id
    and p.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Requirement was not found.' using errcode = 'P0002';
  end if;

  if v_project.status = 'archived' then
    raise exception '[CONFLICT] Cannot review requirements for an archived project.';
  end if;

  select r.*
  into v_req
  from public.requirements r
  where r.id = p_requirement_id
    and r.project_id = v_project_id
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
    and project_id = v_project_id
    and owner_id = v_user_id
  returning * into v_req;

  return v_req;
end;
$$;

alter function public.review_requirement_approval(uuid, text, text, boolean) owner to postgres;
revoke all on function public.review_requirement_approval(uuid, text, text, boolean) from public, anon, service_role;
grant execute on function public.review_requirement_approval(uuid, text, text, boolean) to authenticated;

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

  if p_scope_impact is null or p_scope_impact < 0 or p_scope_impact > 100
     or p_time_cost_impact is null or p_time_cost_impact < 0 or p_time_cost_impact > 100
     or p_dependency_impact is null or p_dependency_impact < 0 or p_dependency_impact > 100
     or p_urgency is null or p_urgency < 0 or p_urgency > 100
     or p_weighted_importance_score is null or p_weighted_importance_score < 0 or p_weighted_importance_score > 100 then
    raise exception '[VALIDATION_ERROR] Importance factor and weighted scores must be between 0 and 100.';
  end if;

  if pg_catalog.jsonb_typeof(coalesce(p_evidence, '[]'::jsonb)) <> 'array' then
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

  for v_ev_elem in select value from pg_catalog.jsonb_array_elements(coalesce(p_evidence, '[]'::jsonb))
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

alter function public.create_requirement_with_evidence(uuid, text, text, text, text, numeric, numeric, numeric, numeric, numeric, text, text, jsonb, text, jsonb) owner to postgres;
revoke all on function public.create_requirement_with_evidence(uuid, text, text, text, text, numeric, numeric, numeric, numeric, numeric, text, text, jsonb, text, jsonb) from public, anon, service_role;
grant execute on function public.create_requirement_with_evidence(uuid, text, text, text, text, numeric, numeric, numeric, numeric, numeric, text, text, jsonb, text, jsonb) to authenticated;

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
  v_project_id uuid;
  v_project public.projects%rowtype;
  v_req public.requirements%rowtype;
  v_next_title text;
  v_next_desc text;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  if p_category is not null and p_category not in ('functional', 'non_functional', 'technical', 'constraint', 'ux') then
    raise exception '[VALIDATION_ERROR] Invalid requirement category: %.', p_category;
  end if;

  if p_classification is not null and p_classification not in ('confirmed', 'unclear') then
    raise exception '[VALIDATION_ERROR] Invalid requirement classification: %.', p_classification;
  end if;

  if p_priority_band is not null and p_priority_band not in ('low', 'medium', 'high', 'critical') then
    raise exception '[VALIDATION_ERROR] Invalid priorityBand: %.', p_priority_band;
  end if;

  if (p_scope_impact is not null and (p_scope_impact < 0 or p_scope_impact > 100))
     or (p_time_cost_impact is not null and (p_time_cost_impact < 0 or p_time_cost_impact > 100))
     or (p_dependency_impact is not null and (p_dependency_impact < 0 or p_dependency_impact > 100))
     or (p_urgency is not null and (p_urgency < 0 or p_urgency > 100))
     or (p_weighted_importance_score is not null and (p_weighted_importance_score < 0 or p_weighted_importance_score > 100)) then
    raise exception '[VALIDATION_ERROR] Importance factor and weighted scores must be between 0 and 100.';
  end if;

  select r.project_id
  into v_project_id
  from public.requirements r
  where r.id = p_requirement_id
    and r.owner_id = v_user_id;

  if v_project_id is null then
    raise exception '[NOT_FOUND] Requirement was not found.' using errcode = 'P0002';
  end if;

  -- Canonical lock order: parent projects row strictly before requirements
  select p.*
  into v_project
  from public.projects p
  where p.id = v_project_id
    and p.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Requirement was not found.' using errcode = 'P0002';
  end if;

  if v_project.status = 'archived' then
    raise exception '[CONFLICT] Cannot edit requirements for an archived project.';
  end if;

  select r.*
  into v_req
  from public.requirements r
  where r.id = p_requirement_id
    and r.project_id = v_project_id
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
    and project_id = v_project_id
    and owner_id = v_user_id
  returning * into v_req;

  return v_req;
end;
$$;

alter function public.update_requirement_details(uuid, text, text, text, text, numeric, numeric, numeric, numeric, numeric, text, text, jsonb, text) owner to postgres;
revoke all on function public.update_requirement_details(uuid, text, text, text, text, numeric, numeric, numeric, numeric, numeric, text, text, jsonb, text) from public, anon, service_role;
grant execute on function public.update_requirement_details(uuid, text, text, text, text, numeric, numeric, numeric, numeric, numeric, text, text, jsonb, text) to authenticated;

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
  v_project_id uuid;
  v_project public.projects%rowtype;
  v_req public.requirements%rowtype;
  v_ev public.requirement_evidence%rowtype;
  v_trimmed_label text := pg_catalog.btrim(coalesce(p_source_label, ''));
  v_trimmed_excerpt text := pg_catalog.btrim(coalesce(p_excerpt, ''));
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  if p_source_type not in ('transcript', 'document', 'email', 'note') then
    raise exception '[VALIDATION_ERROR] Client-instruction evidence only permits transcript, document, email, or note.';
  end if;

  if pg_catalog.char_length(v_trimmed_label) not between 1 and 160 then
    raise exception '[VALIDATION_ERROR] Evidence sourceLabel must be between 1 and 160 characters.';
  end if;

  if pg_catalog.char_length(v_trimmed_excerpt) not between 1 and 2000 then
    raise exception '[VALIDATION_ERROR] Evidence excerpt must be between 1 and 2000 characters.';
  end if;

  select r.project_id
  into v_project_id
  from public.requirements r
  where r.id = p_requirement_id
    and r.owner_id = v_user_id;

  if v_project_id is null then
    raise exception '[NOT_FOUND] Requirement was not found.' using errcode = 'P0002';
  end if;

  -- Canonical lock order: parent projects row strictly before requirements
  select p.*
  into v_project
  from public.projects p
  where p.id = v_project_id
    and p.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Requirement was not found.' using errcode = 'P0002';
  end if;

  if v_project.status = 'archived' then
    raise exception '[CONFLICT] Cannot add evidence to requirements in an archived project.';
  end if;

  select r.*
  into v_req
  from public.requirements r
  where r.id = p_requirement_id
    and r.project_id = v_project_id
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
    v_trimmed_label,
    v_trimmed_excerpt,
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

alter function public.add_client_instruction_evidence(uuid, text, text, text, text, text) owner to postgres;
revoke all on function public.add_client_instruction_evidence(uuid, text, text, text, text, text) from public, anon, service_role;
grant execute on function public.add_client_instruction_evidence(uuid, text, text, text, text, text) to authenticated;

-- ============================================================================
-- 6. Harden review_clarification_response_atomic(): Explicit Archived Rejection
-- ============================================================================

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
  v_project public.projects%rowtype;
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

  select p.*
  into v_project
  from public.projects p
  where p.id = v_project_id
    and p.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Clarification response was not found.' using errcode = 'P0002';
  end if;

  if v_project.status = 'archived' then
    raise exception '[CONFLICT] Cannot review clarification responses for an archived project.';
  end if;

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

  if p_review_status = 'approved' and coalesce(array_length(p_evidence_target_requirement_ids, 1), 0) > 0 then
    select coalesce(array_agg(distinct tid order by tid), '{}'::uuid[])
    into v_sorted_unique_targets
    from unnest(p_evidence_target_requirement_ids) as tid;
  end if;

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
    and project_id = v_project_id
    and owner_id = v_user_id
  returning * into v_response;

  update public.clarification_questions
  set status = case
    when p_review_status = 'approved' then 'accepted'
    when p_review_status = 'rejected' then 'rejected'
    else 'sent'
  end
  where id = v_question.id
    and project_id = v_project_id
    and owner_id = v_user_id;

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

alter function public.review_clarification_response_atomic(uuid, text, text, uuid[]) owner to postgres;
revoke all on function public.review_clarification_response_atomic(uuid, text, text, uuid[]) from public, anon, service_role;
grant execute on function public.review_clarification_response_atomic(uuid, text, text, uuid[]) to authenticated;
