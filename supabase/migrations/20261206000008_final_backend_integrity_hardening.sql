-- BriefReady: Final Backend Integrity Hardening (Additive Migration)
--
-- Addresses findings from the full migrations 000001-000007 audit without modifying
-- previously applied migrations 000001-000005:
-- 1. Adds missing foreign-key indexes on frequently filtered child columns.
-- 2. Updates `public.set_updated_at()` to use true `timestamptz` (`pg_catalog.now()`).
-- 3. Explicitly qualifies outer-table references on `public.analysis_runs` INSERT/UPDATE
--    RLS policies for consistency with 20261206000001.
-- 4. Adds `trg_requirements_enforce_importance_consistency` to guarantee stored
--    `weighted_importance_score` always matches its 4 component factors.
-- 5. Applies uniform least-privilege table grants (`revoke all ... from public, anon`,
--    `grant ... to authenticated`) across all initial tables.

begin;

-- 1. Missing FK indexes used by batched repository lookups
create index if not exists idx_requirement_evidence_project_id
  on public.requirement_evidence(project_id);
create index if not exists idx_clarification_questions_missing_info_id
  on public.clarification_questions(missing_info_id);
create index if not exists idx_clarification_questions_requirement_id
  on public.clarification_questions(requirement_id);
create index if not exists idx_clarification_responses_project_id
  on public.clarification_responses(project_id);

-- 2. True timestamptz in set_updated_at()
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = pg_catalog.now();
  return new;
end;
$$;

-- 3. Explicit outer-table column qualification on analysis_runs INSERT/UPDATE policies
drop policy if exists "Users can create their own analysis runs" on public.analysis_runs;
create policy "Users can create their own analysis runs"
  on public.analysis_runs for insert
  with check (
    auth.uid() = public.analysis_runs.owner_id
    and exists (
      select 1 from public.projects p
      where p.id = public.analysis_runs.project_id
        and p.owner_id = auth.uid()
    )
  );

drop policy if exists "Users can update their own analysis runs" on public.analysis_runs;
create policy "Users can update their own analysis runs"
  on public.analysis_runs for update
  using (auth.uid() = public.analysis_runs.owner_id)
  with check (
    auth.uid() = public.analysis_runs.owner_id
    and exists (
      select 1 from public.projects p
      where p.id = public.analysis_runs.project_id
        and p.owner_id = auth.uid()
    )
  );

-- 4. Weighted importance score consistency invariant on public.requirements
create or replace function public.enforce_requirement_importance_consistency()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_expected numeric(4, 2);
begin
  v_expected := pg_catalog.round(
    (
      new.scope_impact * 0.40
      + new.time_cost_impact * 0.25
      + new.dependency_impact * 0.25
      + new.urgency * 0.10
    )::numeric,
    2
  );

  if pg_catalog.abs(new.weighted_importance_score - v_expected) > 0.02 then
    raise exception 'weighted_importance_score (%) contradicts component importance factors (expected %).',
      new.weighted_importance_score,
      v_expected
      using errcode = '22023';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_requirements_enforce_importance_consistency on public.requirements;
create trigger trg_requirements_enforce_importance_consistency
  before insert or update on public.requirements
  for each row execute function public.enforce_requirement_importance_consistency();

-- 5. Explicit least-privilege table grants on remaining 000001 tables
revoke all on table public.projects from public, anon;
grant select, insert, update, delete on table public.projects to authenticated;

revoke all on table public.missing_information from public, anon;
grant select, insert, update, delete on table public.missing_information to authenticated;

revoke all on table public.clarification_questions from public, anon;
grant select, insert, update, delete on table public.clarification_questions to authenticated;

revoke all on table public.clarification_responses from public, anon;
grant select, insert, update, delete on table public.clarification_responses to authenticated;

revoke all on table public.requirement_briefs from public, anon;
grant select, insert, update, delete on table public.requirement_briefs to authenticated;

revoke all on table public.checklist_tasks from public, anon;
grant select, insert, update, delete on table public.checklist_tasks to authenticated;

revoke all on table public.readiness_assessments from public, anon;
grant select, insert, update, delete on table public.readiness_assessments to authenticated;

commit;
