-- BriefReady Phase 2: Concurrency-Safe Brief Versioning & Unique Version Constraint
--
-- Additive migration:
-- - Adds `uq_requirement_briefs_project_version` on `(project_id, version)` in
--   `public.requirement_briefs`.
-- - Adds `public.create_requirement_brief_version(...)` (SECURITY INVOKER,
--   `set search_path = ''`) to serialize version allocation under a `FOR UPDATE`
--   lock on the owning `public.projects` row.

begin;

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_constraint c
    where c.conname = 'uq_requirement_briefs_project_version'
      and c.conrelid = 'public.requirement_briefs'::regclass
  ) then
    alter table public.requirement_briefs
      add constraint uq_requirement_briefs_project_version
      unique (project_id, version);
  end if;
end
$$;

create or replace function public.create_requirement_brief_version(
  p_project_id uuid,
  p_status text,
  p_title text,
  p_summary text,
  p_sections jsonb,
  p_approved_requirement_ids uuid[],
  p_unresolved_missing_info_ids uuid[]
)
returns setof public.requirement_briefs
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid;
  v_project_lock integer;
  v_next_version integer;
  v_approved_ids uuid[];
  v_unresolved_ids uuid[];
  v_valid_req_count integer;
  v_valid_gap_count integer;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_project_id is null then
    raise exception 'p_project_id is required.' using errcode = '22023';
  end if;

  if p_status is null or p_status not in ('draft', 'ready_for_review', 'finalized') then
    raise exception 'Invalid brief status: %.', coalesce(p_status, '<null>')
      using errcode = '22023';
  end if;

  if p_title is null or pg_catalog.btrim(p_title) = '' then
    raise exception 'Brief title must be a non-empty string.' using errcode = '22023';
  end if;

  if p_sections is null or pg_catalog.jsonb_typeof(p_sections) is distinct from 'array' then
    raise exception 'p_sections must be a JSON array.' using errcode = '22023';
  end if;

  -- Lock the owned project row BEFORE reading max(version) to serialize concurrent brief versions.
  select 1
  into v_project_lock
  from public.projects p
  where p.id = p_project_id
    and p.owner_id = v_uid
  for update;

  if not found then
    raise exception 'Project not found or access denied.' using errcode = '42501';
  end if;

  select coalesce(pg_catalog.array_agg(distinct id), '{}'::uuid[])
  into v_approved_ids
  from pg_catalog.unnest(coalesce(p_approved_requirement_ids, '{}'::uuid[])) as t(id)
  where id is not null;

  if pg_catalog.cardinality(v_approved_ids) > 0 then
    select count(*)
    into v_valid_req_count
    from public.requirements r
    where r.project_id = p_project_id
      and r.owner_id = v_uid
      and r.approval_status = 'approved'
      and r.id = any(v_approved_ids);

    if v_valid_req_count <> pg_catalog.cardinality(v_approved_ids) then
      raise exception 'Brief references unapproved or cross-project requirements.'
        using errcode = 'P0001';
    end if;
  end if;

  select coalesce(pg_catalog.array_agg(distinct id), '{}'::uuid[])
  into v_unresolved_ids
  from pg_catalog.unnest(coalesce(p_unresolved_missing_info_ids, '{}'::uuid[])) as t(id)
  where id is not null;

  if pg_catalog.cardinality(v_unresolved_ids) > 0 then
    select count(*)
    into v_valid_gap_count
    from public.missing_information m
    where m.project_id = p_project_id
      and m.owner_id = v_uid
      and m.id = any(v_unresolved_ids);

    if v_valid_gap_count <> pg_catalog.cardinality(v_unresolved_ids) then
      raise exception 'Brief references invalid or cross-project missing_information items.'
        using errcode = 'P0001';
    end if;
  end if;

  select coalesce(max(b.version), 0) + 1
  into v_next_version
  from public.requirement_briefs b
  where b.project_id = p_project_id
    and b.owner_id = v_uid;

  return query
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
    v_uid,
    v_next_version,
    p_status,
    pg_catalog.btrim(p_title),
    coalesce(p_summary, ''),
    p_sections,
    v_approved_ids,
    v_unresolved_ids
  )
  returning *;
end;
$$;

revoke execute on function public.create_requirement_brief_version(
  uuid,
  text,
  text,
  text,
  jsonb,
  uuid[],
  uuid[]
) from public, anon;

grant execute on function public.create_requirement_brief_version(
  uuid,
  text,
  text,
  text,
  jsonb,
  uuid[],
  uuid[]
) to authenticated;

commit;
