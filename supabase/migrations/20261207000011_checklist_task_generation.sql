-- BriefReady P4.9 Migration 000011: Checklist Task Creation Mode & Idempotent Generation RPC
-- Extends public.checklist_tasks with minimal creation_mode provenance ('manual' vs 'generated'),
-- enforces at most one active generated task per approved requirement via a partial unique index
-- (resilient even when generated task titles/descriptions are later edited), and provides atomic
-- generate_checklist_tasks_from_approved(p_project_id uuid) under canonical project locks.
-- Preserves all 000007 table privileges (authenticated SELECT/INSERT/UPDATE/DELETE via RLS)
-- and trg_checklist_tasks_require_approved integrity guarantees.

-- ============================================================================
-- 1. Task creation provenance & partial unique index for retry-safe generation
-- ============================================================================

alter table public.checklist_tasks
  add column if not exists creation_mode text not null default 'manual'
    check (creation_mode in ('manual', 'generated'));

create unique index if not exists uq_checklist_tasks_generated_per_requirement
  on public.checklist_tasks(project_id, requirement_id)
  where creation_mode = 'generated';

-- ============================================================================
-- 2. Atomic deterministic generation RPC: generate_checklist_tasks_from_approved
-- ============================================================================

create or replace function public.generate_checklist_tasks_from_approved(
  p_project_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_project public.projects%rowtype;
  v_eligible_count integer := 0;
  v_created_ids uuid[] := '{}'::uuid[];
  v_created_count integer := 0;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  if p_project_id is null then
    raise exception '[VALIDATION_ERROR] projectId is required.';
  end if;

  -- Canonical lock order: parent projects row FOR UPDATE strictly first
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
    raise exception '[CONFLICT] Cannot generate checklist tasks for an archived project.';
  end if;

  select pg_catalog.count(*)::integer
  into v_eligible_count
  from public.requirements r
  where r.project_id = p_project_id
    and r.owner_id = v_user_id
    and r.approval_status = 'approved';

  if v_eligible_count = 0 then
    raise exception '[UNPROCESSABLE_ENTITY] Approve at least one requirement before generating checklist tasks.';
  end if;

  with eligible as (
    select
      r.id as requirement_id,
      r.code,
      r.title,
      r.description,
      r.priority_band,
      r.weighted_importance_score
    from public.requirements r
    where r.project_id = p_project_id
      and r.owner_id = v_user_id
      and r.approval_status = 'approved'
    order by r.weighted_importance_score desc, r.code asc, r.created_at asc
  ),
  inserted as (
    insert into public.checklist_tasks (
      project_id,
      requirement_id,
      owner_id,
      title,
      description,
      status,
      priority,
      importance_score,
      creation_mode
    )
    select
      p_project_id,
      e.requirement_id,
      v_user_id,
      pg_catalog.left(pg_catalog.btrim(e.code || ': ' || e.title), 200),
      pg_catalog.left(pg_catalog.btrim(e.description), 4000),
      'todo',
      e.priority_band,
      e.weighted_importance_score,
      'generated'
    from eligible e
    on conflict (project_id, requirement_id)
    where creation_mode = 'generated'
    do nothing
    returning id
  )
  select coalesce(pg_catalog.array_agg(id order by id), '{}'::uuid[])
  into v_created_ids
  from inserted;

  v_created_count := coalesce(pg_catalog.array_length(v_created_ids, 1), 0);

  return pg_catalog.jsonb_build_object(
    'eligibleApprovedCount', v_eligible_count,
    'createdCount', v_created_count,
    'skippedExistingCount', v_eligible_count - v_created_count,
    'createdTaskIds', v_created_ids
  );
end;
$$;

alter function public.generate_checklist_tasks_from_approved(uuid) owner to postgres;
revoke all on function public.generate_checklist_tasks_from_approved(uuid) from public, anon, service_role;
grant execute on function public.generate_checklist_tasks_from_approved(uuid) to authenticated;
