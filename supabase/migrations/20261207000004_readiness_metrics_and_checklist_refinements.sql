-- BriefReady B3 Migration 000004: Readiness Metrics Snapshot, Exclusion Denominator Helpers & Checklist Traceability

-- 1. Add structured metrics snapshot column to readiness_assessments (excluding rejected & superseded requirements)
alter table public.readiness_assessments
  add column if not exists metrics jsonb not null default '{}'::jsonb;

-- Make readiness_assessments append-only historical snapshots
drop policy if exists "Users can update their own readiness assessments" on public.readiness_assessments;
drop policy if exists "Users can delete their own readiness assessments" on public.readiness_assessments;
revoke update, delete on public.readiness_assessments from authenticated;

-- Briefs are versioned audit records; prevent authenticated row deletion
drop policy if exists "Users can delete their own briefs" on public.requirement_briefs;
revoke delete on public.requirement_briefs from authenticated;

-- 2. Database helper computing active readiness metrics cleanly (rejected & superseded excluded from denominator)
create or replace function public.compute_project_readiness_metrics(
  p_project_id uuid,
  p_owner_id uuid
)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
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
    and r.owner_id = p_owner_id;

  select count(*)
  into v_open_missing_info
  from public.missing_information m
  where m.project_id = p_project_id
    and m.owner_id = p_owner_id
    and m.status = 'open';

  select count(*)
  into v_pending_clarification_reviews
  from public.clarification_responses cr
  where cr.project_id = p_project_id
    and cr.owner_id = p_owner_id
    and cr.review_status in ('pending_review', 'needs_followup');

  select count(*)
  into v_checklist_count
  from public.checklist_tasks ct
  where ct.project_id = p_project_id
    and ct.owner_id = p_owner_id;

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

revoke all on function public.compute_project_readiness_metrics(uuid, uuid) from public;
grant execute on function public.compute_project_readiness_metrics(uuid, uuid) to authenticated;

-- 3. Checklist query performance index for project boards
create index if not exists idx_checklist_tasks_project_status_importance
  on public.checklist_tasks(project_id, status, importance_score desc);
