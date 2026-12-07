-- BriefReady B3 Migration 000001: RLS Outer-Column Qualification, Trigger Hardening, Indexes & Brief Versioning
-- Fixes unqualified inner EXISTS predicates in 20261205000001_initial_schema.sql where
-- child tables and parent tables both carried `project_id` (self-comparison bug).

-- 1. Harden updated_at and checklist approval trigger functions with pg_catalog qualification
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = timezone('utc', pg_catalog.now());
  return new;
end;
$$;

create or replace function public.enforce_checklist_requirement_approved()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  req_approval text;
  req_project_id uuid;
  req_owner_id uuid;
begin
  select r.approval_status, r.project_id, r.owner_id
  into req_approval, req_project_id, req_owner_id
  from public.requirements r
  where r.id = new.requirement_id;

  if req_project_id is null or req_project_id <> new.project_id or req_owner_id <> new.owner_id then
    raise exception 'Checklist task requirement must belong to the same owned project.';
  end if;

  if req_approval <> 'approved' then
    raise exception 'Only developer-approved requirements may generate checklist tasks (current status: %).', req_approval;
  end if;

  return new;
end;
$$;

-- 2. Re-create qualified INSERT / UPDATE RLS policies across nested initial tables
drop policy if exists "Users can create their own requirements" on public.requirements;
create policy "Users can create their own requirements"
  on public.requirements for insert
  to authenticated
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = public.requirements.project_id
        and p.owner_id = auth.uid()
    )
  );

drop policy if exists "Users can update their own requirements" on public.requirements;
create policy "Users can update their own requirements"
  on public.requirements for update
  to authenticated
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = public.requirements.project_id
        and p.owner_id = auth.uid()
    )
  );

drop policy if exists "Users can create their own requirement evidence" on public.requirement_evidence;
create policy "Users can create their own requirement evidence"
  on public.requirement_evidence for insert
  to authenticated
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.requirements r
      where r.id = public.requirement_evidence.requirement_id
        and r.project_id = public.requirement_evidence.project_id
        and r.owner_id = auth.uid()
    )
  );

drop policy if exists "Users can update their own requirement evidence" on public.requirement_evidence;
create policy "Users can update their own requirement evidence"
  on public.requirement_evidence for update
  to authenticated
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.requirements r
      where r.id = public.requirement_evidence.requirement_id
        and r.project_id = public.requirement_evidence.project_id
        and r.owner_id = auth.uid()
    )
  );

drop policy if exists "Users can create their own missing information" on public.missing_information;
create policy "Users can create their own missing information"
  on public.missing_information for insert
  to authenticated
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = public.missing_information.project_id
        and p.owner_id = auth.uid()
    )
  );

drop policy if exists "Users can update their own missing information" on public.missing_information;
create policy "Users can update their own missing information"
  on public.missing_information for update
  to authenticated
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = public.missing_information.project_id
        and p.owner_id = auth.uid()
    )
  );

drop policy if exists "Users can create their own clarification questions" on public.clarification_questions;
create policy "Users can create their own clarification questions"
  on public.clarification_questions for insert
  to authenticated
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = public.clarification_questions.project_id
        and p.owner_id = auth.uid()
    )
    and (
      public.clarification_questions.missing_info_id is null
      or exists (
        select 1 from public.missing_information m
        where m.id = public.clarification_questions.missing_info_id
          and m.project_id = public.clarification_questions.project_id
          and m.owner_id = auth.uid()
      )
    )
    and (
      public.clarification_questions.requirement_id is null
      or exists (
        select 1 from public.requirements r
        where r.id = public.clarification_questions.requirement_id
          and r.project_id = public.clarification_questions.project_id
          and r.owner_id = auth.uid()
      )
    )
  );

drop policy if exists "Users can update their own clarification questions" on public.clarification_questions;
create policy "Users can update their own clarification questions"
  on public.clarification_questions for update
  to authenticated
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = public.clarification_questions.project_id
        and p.owner_id = auth.uid()
    )
    and (
      public.clarification_questions.missing_info_id is null
      or exists (
        select 1 from public.missing_information m
        where m.id = public.clarification_questions.missing_info_id
          and m.project_id = public.clarification_questions.project_id
          and m.owner_id = auth.uid()
      )
    )
    and (
      public.clarification_questions.requirement_id is null
      or exists (
        select 1 from public.requirements r
        where r.id = public.clarification_questions.requirement_id
          and r.project_id = public.clarification_questions.project_id
          and r.owner_id = auth.uid()
      )
    )
  );

drop policy if exists "Users can create their own clarification responses" on public.clarification_responses;
create policy "Users can create their own clarification responses"
  on public.clarification_responses for insert
  to authenticated
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.clarification_questions q
      where q.id = public.clarification_responses.question_id
        and q.project_id = public.clarification_responses.project_id
        and q.owner_id = auth.uid()
    )
  );

drop policy if exists "Users can update their own clarification responses" on public.clarification_responses;
create policy "Users can update their own clarification responses"
  on public.clarification_responses for update
  to authenticated
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.clarification_questions q
      where q.id = public.clarification_responses.question_id
        and q.project_id = public.clarification_responses.project_id
        and q.owner_id = auth.uid()
    )
  );

drop policy if exists "Users can create their own briefs" on public.requirement_briefs;
create policy "Users can create their own briefs"
  on public.requirement_briefs for insert
  to authenticated
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = public.requirement_briefs.project_id
        and p.owner_id = auth.uid()
    )
  );

drop policy if exists "Users can update their own briefs" on public.requirement_briefs;
create policy "Users can update their own briefs"
  on public.requirement_briefs for update
  to authenticated
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = public.requirement_briefs.project_id
        and p.owner_id = auth.uid()
    )
  );

drop policy if exists "Users can create their own checklist tasks" on public.checklist_tasks;
create policy "Users can create their own checklist tasks"
  on public.checklist_tasks for insert
  to authenticated
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.requirements r
      where r.id = public.checklist_tasks.requirement_id
        and r.project_id = public.checklist_tasks.project_id
        and r.owner_id = auth.uid()
    )
  );

drop policy if exists "Users can update their own checklist tasks" on public.checklist_tasks;
create policy "Users can update their own checklist tasks"
  on public.checklist_tasks for update
  to authenticated
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.requirements r
      where r.id = public.checklist_tasks.requirement_id
        and r.project_id = public.checklist_tasks.project_id
        and r.owner_id = auth.uid()
    )
  );

drop policy if exists "Users can create their own readiness assessments" on public.readiness_assessments;
create policy "Users can create their own readiness assessments"
  on public.readiness_assessments for insert
  to authenticated
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = public.readiness_assessments.project_id
        and p.owner_id = auth.uid()
    )
  );

drop policy if exists "Users can update their own readiness assessments" on public.readiness_assessments;
create policy "Users can update their own readiness assessments"
  on public.readiness_assessments for update
  to authenticated
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = public.readiness_assessments.project_id
        and p.owner_id = auth.uid()
    )
  );

-- 3. Brief version uniqueness & missing foreign-key / query-path indexes
create unique index if not exists uq_requirement_briefs_project_version
  on public.requirement_briefs(project_id, version);

create index if not exists idx_projects_owner_status
  on public.projects(owner_id, status);

create index if not exists idx_requirements_project_approval
  on public.requirements(project_id, approval_status);

create index if not exists idx_evidence_project_id
  on public.requirement_evidence(project_id);

create index if not exists idx_clarification_questions_missing_info_id
  on public.clarification_questions(missing_info_id)
  where missing_info_id is not null;

create index if not exists idx_clarification_questions_requirement_id
  on public.clarification_questions(requirement_id)
  where requirement_id is not null;

create index if not exists idx_clarification_responses_project_review
  on public.clarification_responses(project_id, review_status);

create index if not exists idx_readiness_assessments_project_assessed
  on public.readiness_assessments(project_id, assessed_at desc);

-- 4. MVP archive-only project policy & privilege hygiene
revoke all on public.projects from anon;
revoke all on public.requirements from anon;
revoke all on public.requirement_evidence from anon;
revoke all on public.missing_information from anon;
revoke all on public.clarification_questions from anon;
revoke all on public.clarification_responses from anon;
revoke all on public.requirement_briefs from anon;
revoke all on public.checklist_tasks from anon;
revoke all on public.readiness_assessments from anon;
revoke delete on public.projects from authenticated;
