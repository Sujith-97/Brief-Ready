-- BriefReady Phase 1.2: Database Mutation Security Boundary for Requirements & Evidence
--
-- Hardens PostgreSQL privileges and state-transition invariants so authenticated
-- PostgREST clients cannot directly INSERT or UPDATE `public.requirements` or
-- `public.requirement_evidence` to bypass REQ-00N allocation, self-approve
-- requirements, forge approval metadata, or edit material fields without
-- resetting developer approval.
--
-- Ownership / Execution Assumption:
-- - This migration MUST be executed by the database migration / table-owner role
--   (e.g. `postgres` in Supabase) that owns `public.requirements`,
--   `public.requirement_evidence`, `public.projects`, `public.missing_information`,
--   and `public.clarification_questions`.
-- - Because `SECURITY DEFINER` functions run with the owning role's privileges
--   (and `postgres` holds BYPASSRLS in Supabase), every RPC below explicitly
--   enforces `auth.uid()` authentication, project/requirement `owner_id`
--   checks, `SET search_path = ''`, schema qualification, and least-privilege
--   `EXECUTE` grants (`authenticated` only; revoked from `PUBLIC` and `anon`).
--
-- Preserves:
-- - 20261205000001_initial_schema.sql (table schema, FK/CHECK constraints, RLS policies)
-- - 20261206000001_fix_rls_outer_column_qualification.sql (qualified RLS policies)
-- - 20261206000002_atomic_persistence_rpcs.sql (NULL-safe validation, temp_keys,
--   FOR UPDATE project lock, DB-side REQ-00N allocation)

begin;

-- 1. Revoke direct INSERT and UPDATE on requirements and requirement_evidence
--    while keeping SELECT and DELETE under existing owner_id RLS policies.
revoke insert, update on table public.requirements from public, anon, authenticated;
revoke select, delete on table public.requirements from public, anon;
grant select, delete on table public.requirements to authenticated;

revoke insert, update on table public.requirement_evidence from public, anon, authenticated;
revoke select, delete on table public.requirement_evidence from public, anon;
grant select, delete on table public.requirement_evidence to authenticated;

-- 2. Approval invariant trigger on public.requirements (defense-in-depth).
create or replace function public.enforce_requirement_approval_invariants()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_material_changed boolean;
  v_caller_uid uuid;
begin
  if tg_op = 'INSERT' then
    if new.approval_status is distinct from 'pending'
       or new.approved_by is not null
       or new.approved_at is not null then
      raise exception 'New requirements must start in pending approval_status without approval metadata.'
        using errcode = '22023';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.project_id is distinct from old.project_id
       or new.owner_id is distinct from old.owner_id
       or new.code is distinct from old.code then
      raise exception 'Requirement project_id, owner_id, and code are immutable.'
        using errcode = '22023';
    end if;

    v_material_changed :=
      new.title is distinct from old.title
      or new.description is distinct from old.description
      or new.category is distinct from old.category
      or new.classification is distinct from old.classification;

    if v_material_changed then
      -- Reject attempts to grant approval alongside material specification edits.
      if new.approval_status = 'approved'
         and old.approval_status is distinct from 'approved' then
        raise exception 'Cannot approve a requirement while editing material details.'
          using errcode = '22023';
      end if;

      new.approval_status := 'pending';
      new.approved_by := null;
      new.approved_at := null;
      return new;
    end if;

    if new.approval_status = 'approved' then
      v_caller_uid := auth.uid();
      if new.approved_by is null or new.approved_at is null then
        raise exception 'Approved requirements must record approved_by and approved_at.'
          using errcode = '22023';
      end if;
      if v_caller_uid is not null and new.approved_by is distinct from v_caller_uid then
        raise exception 'approved_by must match the authenticated reviewer.'
          using errcode = '42501';
      end if;
    else
      new.approved_by := null;
      new.approved_at := null;
    end if;

    return new;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_requirements_enforce_approval_invariants on public.requirements;
create trigger trg_requirements_enforce_approval_invariants
  before insert or update on public.requirements
  for each row execute function public.enforce_requirement_approval_invariants();

-- 3. Elevate existing atomic persistence RPCs (which already verify auth.uid(),
--    owner_id, and FOR UPDATE project ownership) to SECURITY DEFINER so they
--    remain operational after direct INSERT revocation on requirements/evidence.
alter function public.create_requirements_with_evidence(uuid, jsonb)
  security definer
  set search_path = '';

alter function public.persist_project_analysis(uuid, jsonb, jsonb, jsonb, text, text)
  security definer
  set search_path = '';

-- 4. Update requirement details & scoring RPC (cannot grant approval; material changes reset to pending).
create or replace function public.update_requirement_details(
  p_requirement_id uuid,
  p_patch jsonb
)
returns setof public.requirements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_key text;
  v_existing public.requirements%rowtype;
  v_project_owned boolean;
  v_score_field text;
  v_score_text text;
  v_score_num numeric;
  v_new_title text;
  v_new_description text;
  v_new_category text;
  v_new_classification text;
  v_new_scope_impact numeric(4, 2);
  v_new_time_cost_impact numeric(4, 2);
  v_new_dependency_impact numeric(4, 2);
  v_new_urgency numeric(4, 2);
  v_new_weighted numeric(4, 2);
  v_new_rationale text;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_requirement_id is null then
    raise exception 'p_requirement_id is required.' using errcode = '22023';
  end if;

  if p_patch is null or pg_catalog.jsonb_typeof(p_patch) is distinct from 'object' then
    raise exception 'p_patch must be a JSON object.' using errcode = '22023';
  end if;

  -- Strictly allowlist editable detail/scoring fields; reject approval or identity fields.
  for v_key in
    select key from pg_catalog.jsonb_object_keys(p_patch) as k(key)
  loop
    if v_key not in (
      'title',
      'description',
      'category',
      'classification',
      'scope_impact',
      'time_cost_impact',
      'dependency_impact',
      'urgency',
      'weighted_importance_score',
      'importance_rationale'
    ) then
      raise exception 'Field % cannot be modified via update_requirement_details.', v_key
        using errcode = '22023';
    end if;
  end loop;

  if (p_patch ? 'title') then
    if pg_catalog.jsonb_typeof(p_patch->'title') is distinct from 'string'
       or pg_catalog.btrim(coalesce(p_patch->>'title', '')) = '' then
      raise exception 'Requirement title must be a non-empty string.'
        using errcode = '22023';
    end if;
  end if;

  if (p_patch ? 'description') then
    if pg_catalog.jsonb_typeof(p_patch->'description') is distinct from 'string'
       or pg_catalog.btrim(coalesce(p_patch->>'description', '')) = '' then
      raise exception 'Requirement description must be a non-empty string.'
        using errcode = '22023';
    end if;
  end if;

  if (p_patch ? 'category') then
    if pg_catalog.jsonb_typeof(p_patch->'category') is distinct from 'string'
       or coalesce(p_patch->>'category', '') not in (
         'functional',
         'non_functional',
         'technical',
         'constraint',
         'ux'
       ) then
      raise exception 'Invalid requirement category.' using errcode = '22023';
    end if;
  end if;

  if (p_patch ? 'classification') then
    if pg_catalog.jsonb_typeof(p_patch->'classification') is distinct from 'string'
       or coalesce(p_patch->>'classification', '') not in ('confirmed', 'unclear') then
      raise exception 'Invalid requirement classification.' using errcode = '22023';
    end if;
  end if;

  if (p_patch ? 'importance_rationale')
     and coalesce(pg_catalog.jsonb_typeof(p_patch->'importance_rationale'), '') not in ('null', 'string') then
    raise exception 'importance_rationale must be a string or null.'
      using errcode = '22023';
  end if;

  foreach v_score_field in array array[
    'scope_impact',
    'time_cost_impact',
    'dependency_impact',
    'urgency',
    'weighted_importance_score'
  ]
  loop
    if (p_patch ? v_score_field) then
      if coalesce(pg_catalog.jsonb_typeof(p_patch->v_score_field), '') not in ('number', 'string') then
        raise exception '% must be a numeric value between 0 and 10.', v_score_field
          using errcode = '22023';
      end if;

      v_score_text := pg_catalog.btrim(coalesce(p_patch->>v_score_field, ''));
      if v_score_text = '' or v_score_text !~ '^-?[0-9]+(\.[0-9]+)?$' then
        raise exception '% has an invalid numeric format.', v_score_field
          using errcode = '22023';
      end if;

      v_score_num := v_score_text::numeric;
      if v_score_num is null or v_score_num < 0 or v_score_num > 10 then
        raise exception '% must be between 0 and 10.', v_score_field
          using errcode = '22023';
      end if;
    end if;
  end loop;

  select *
  into v_existing
  from public.requirements r
  where r.id = p_requirement_id
    and r.owner_id = v_uid
  for update;

  if not found then
    return;
  end if;

  select exists (
    select 1 from public.projects p
    where p.id = v_existing.project_id
      and p.owner_id = v_uid
  ) into v_project_owned;

  if not v_project_owned then
    return;
  end if;

  if p_patch = '{}'::jsonb then
    return next v_existing;
    return;
  end if;

  v_new_title := case
    when (p_patch ? 'title') then pg_catalog.btrim(p_patch->>'title')
    else v_existing.title
  end;
  v_new_description := case
    when (p_patch ? 'description') then p_patch->>'description'
    else v_existing.description
  end;
  v_new_category := case
    when (p_patch ? 'category') then p_patch->>'category'
    else v_existing.category
  end;
  v_new_classification := case
    when (p_patch ? 'classification') then p_patch->>'classification'
    else v_existing.classification
  end;
  v_new_scope_impact := case
    when (p_patch ? 'scope_impact') then (pg_catalog.btrim(p_patch->>'scope_impact'))::numeric(4, 2)
    else v_existing.scope_impact
  end;
  v_new_time_cost_impact := case
    when (p_patch ? 'time_cost_impact') then (pg_catalog.btrim(p_patch->>'time_cost_impact'))::numeric(4, 2)
    else v_existing.time_cost_impact
  end;
  v_new_dependency_impact := case
    when (p_patch ? 'dependency_impact') then (pg_catalog.btrim(p_patch->>'dependency_impact'))::numeric(4, 2)
    else v_existing.dependency_impact
  end;
  v_new_urgency := case
    when (p_patch ? 'urgency') then (pg_catalog.btrim(p_patch->>'urgency'))::numeric(4, 2)
    else v_existing.urgency
  end;
  v_new_weighted := case
    when (p_patch ? 'weighted_importance_score') then (pg_catalog.btrim(p_patch->>'weighted_importance_score'))::numeric(4, 2)
    else v_existing.weighted_importance_score
  end;
  v_new_rationale := case
    when (p_patch ? 'importance_rationale') then p_patch->>'importance_rationale'
    else v_existing.importance_rationale
  end;

  return query
  update public.requirements r
  set
    title = v_new_title,
    description = v_new_description,
    category = v_new_category,
    classification = v_new_classification,
    scope_impact = v_new_scope_impact,
    time_cost_impact = v_new_time_cost_impact,
    dependency_impact = v_new_dependency_impact,
    urgency = v_new_urgency,
    weighted_importance_score = v_new_weighted,
    importance_rationale = v_new_rationale
  where r.id = p_requirement_id
    and r.owner_id = v_uid
  returning r.*;
end;
$$;

-- 5. Dedicated developer approval / rejection review RPC.
create or replace function public.review_requirement_approval(
  p_requirement_id uuid,
  p_approval_status text,
  p_reviewer_notes text default null
)
returns setof public.requirements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_requirement_id is null then
    raise exception 'p_requirement_id is required.' using errcode = '22023';
  end if;

  if p_approval_status is null
     or p_approval_status not in ('pending', 'approved', 'rejected', 'needs_revision') then
    raise exception 'Invalid approval_status: %.', coalesce(p_approval_status, '<null>')
      using errcode = '22023';
  end if;

  return query
  update public.requirements r
  set
    approval_status = p_approval_status,
    reviewer_notes = p_reviewer_notes,
    approved_by = case
      when p_approval_status = 'approved' then v_uid
      else null
    end,
    approved_at = case
      when p_approval_status = 'approved' then pg_catalog.timezone('utc', pg_catalog.now())
      else null
    end
  where r.id = p_requirement_id
    and r.owner_id = v_uid
    and exists (
      select 1 from public.projects p
      where p.id = r.project_id
        and p.owner_id = v_uid
    )
  returning r.*;
end;
$$;

-- 6. Dedicated evidence attachment RPC for owned same-project requirements.
create or replace function public.add_requirement_evidence(
  p_project_id uuid,
  p_requirement_id uuid,
  p_items jsonb
)
returns setof public.requirement_evidence
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_req_owned boolean;
  v_ev jsonb;
  v_max_evidence constant integer := 50;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_project_id is null then
    raise exception 'p_project_id is required.' using errcode = '22023';
  end if;

  if p_requirement_id is null then
    raise exception 'p_requirement_id is required.' using errcode = '22023';
  end if;

  if p_items is null or pg_catalog.jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'p_items must be a JSON array.' using errcode = '22023';
  end if;

  if pg_catalog.jsonb_array_length(p_items) > v_max_evidence then
    raise exception 'p_items exceeds maximum batch size of %.', v_max_evidence
      using errcode = '22023';
  end if;

  for v_ev in
    select value from pg_catalog.jsonb_array_elements(p_items)
  loop
    if v_ev is null or pg_catalog.jsonb_typeof(v_ev) is distinct from 'object' then
      raise exception 'Each evidence item must be a JSON object.'
        using errcode = '22023';
    end if;

    if pg_catalog.jsonb_typeof(v_ev->'source_type') is distinct from 'string'
       or coalesce(v_ev->>'source_type', '') not in (
         'transcript',
         'document',
         'email',
         'note',
         'clarification'
       ) then
      raise exception 'Invalid evidence source_type.' using errcode = '22023';
    end if;

    if pg_catalog.jsonb_typeof(v_ev->'source_label') is distinct from 'string'
       or pg_catalog.btrim(coalesce(v_ev->>'source_label', '')) = '' then
      raise exception 'Evidence source_label must be a non-empty string.'
        using errcode = '22023';
    end if;

    if pg_catalog.jsonb_typeof(v_ev->'excerpt') is distinct from 'string'
       or pg_catalog.btrim(coalesce(v_ev->>'excerpt', '')) = '' then
      raise exception 'Evidence excerpt must be a non-empty string.'
        using errcode = '22023';
    end if;

    if (v_ev ? 'location_hint')
       and coalesce(pg_catalog.jsonb_typeof(v_ev->'location_hint'), '') not in ('null', 'string') then
      raise exception 'Evidence location_hint must be a string or null.'
        using errcode = '22023';
    end if;

    if (v_ev ? 'confidence_note')
       and coalesce(pg_catalog.jsonb_typeof(v_ev->'confidence_note'), '') not in ('null', 'string') then
      raise exception 'Evidence confidence_note must be a string or null.'
        using errcode = '22023';
    end if;
  end loop;

  select exists (
    select 1
    from public.requirements r
    join public.projects p on p.id = r.project_id
    where r.id = p_requirement_id
      and r.project_id = p_project_id
      and r.owner_id = v_uid
      and p.owner_id = v_uid
  ) into v_req_owned;

  if not v_req_owned then
    raise exception 'Requirement not found or access denied.' using errcode = '23503';
  end if;

  if pg_catalog.jsonb_array_length(p_items) = 0 then
    return;
  end if;

  for v_ev in
    select value from pg_catalog.jsonb_array_elements(p_items)
  loop
    return query
    insert into public.requirement_evidence (
      requirement_id,
      project_id,
      owner_id,
      source_type,
      source_label,
      excerpt,
      location_hint,
      confidence_note
    )
    values (
      p_requirement_id,
      p_project_id,
      v_uid,
      v_ev->>'source_type',
      pg_catalog.btrim(v_ev->>'source_label'),
      v_ev->>'excerpt',
      v_ev->>'location_hint',
      v_ev->>'confidence_note'
    )
    returning *;
  end loop;
end;
$$;

-- 7. Explicit least-privilege EXECUTE permissions across all 5 requirement/evidence RPCs.
revoke execute on function public.create_requirements_with_evidence(uuid, jsonb) from public, anon;
grant execute on function public.create_requirements_with_evidence(uuid, jsonb) to authenticated;

revoke execute on function public.persist_project_analysis(uuid, jsonb, jsonb, jsonb, text, text) from public, anon;
grant execute on function public.persist_project_analysis(uuid, jsonb, jsonb, jsonb, text, text) to authenticated;

revoke execute on function public.update_requirement_details(uuid, jsonb) from public, anon;
grant execute on function public.update_requirement_details(uuid, jsonb) to authenticated;

revoke execute on function public.review_requirement_approval(uuid, text, text) from public, anon;
grant execute on function public.review_requirement_approval(uuid, text, text) to authenticated;

revoke execute on function public.add_requirement_evidence(uuid, uuid, jsonb) from public, anon;
grant execute on function public.add_requirement_evidence(uuid, uuid, jsonb) to authenticated;

commit;
