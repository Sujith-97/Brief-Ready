-- BriefReady: Atomic Readiness Assessment Persistence & Project Score Sync
--
-- Additive migration:
-- - Adds `public.record_readiness_assessment(...)` (SECURITY INVOKER,
--   `set search_path = ''`) so updating `public.projects.readiness_score` and
--   inserting the `public.readiness_assessments` snapshot execute atomically
--   inside a single PostgreSQL transaction under caller RLS + FOR UPDATE lock.

begin;

create or replace function public.record_readiness_assessment(
  p_project_id uuid,
  p_score numeric,
  p_status text,
  p_is_brief_ready boolean,
  p_reasons jsonb,
  p_assessed_at timestamptz default pg_catalog.now()
)
returns setof public.readiness_assessments
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid;
  v_project_lock integer;
  v_score numeric(5, 2);
  v_assessed_at timestamptz;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_project_id is null then
    raise exception 'p_project_id is required.' using errcode = '22023';
  end if;

  if p_score is null or not (p_score >= 0 and p_score <= 100) then
    raise exception 'p_score must be between 0 and 100.' using errcode = '22023';
  end if;

  if p_status is null
     or p_status not in ('not_ready', 'needs_clarification', 'partially_ready', 'ready') then
    raise exception 'Invalid readiness status: %.', coalesce(p_status, '<null>')
      using errcode = '22023';
  end if;

  if p_is_brief_ready is null then
    raise exception 'p_is_brief_ready is required.' using errcode = '22023';
  end if;

  if p_reasons is null or pg_catalog.jsonb_typeof(p_reasons) is distinct from 'array' then
    raise exception 'p_reasons must be a JSON array.' using errcode = '22023';
  end if;

  select 1
  into v_project_lock
  from public.projects p
  where p.id = p_project_id
    and p.owner_id = v_uid
  for update;

  if not found then
    raise exception 'Project not found or access denied.' using errcode = '42501';
  end if;

  v_score := pg_catalog.round(p_score, 2);
  v_assessed_at := coalesce(p_assessed_at, pg_catalog.now());

  update public.projects
  set readiness_score = v_score
  where id = p_project_id
    and owner_id = v_uid;

  return query
  insert into public.readiness_assessments (
    project_id,
    owner_id,
    score,
    status,
    is_brief_ready,
    reasons,
    assessed_at
  )
  values (
    p_project_id,
    v_uid,
    v_score,
    p_status,
    p_is_brief_ready,
    p_reasons,
    v_assessed_at
  )
  returning *;
end;
$$;

revoke execute on function public.record_readiness_assessment(
  uuid,
  numeric,
  text,
  boolean,
  jsonb,
  timestamptz
) from public, anon;

grant execute on function public.record_readiness_assessment(
  uuid,
  numeric,
  text,
  boolean,
  jsonb,
  timestamptz
) to authenticated;

commit;
