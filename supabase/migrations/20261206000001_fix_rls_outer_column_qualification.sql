-- BriefReady Phase 0.1: Fix PostgreSQL RLS Outer-Table Column Qualification
--
-- In 20261205000001_initial_schema.sql, the INSERT and UPDATE policies on
-- requirement_evidence, clarification_questions, clarification_responses, and
-- checklist_tasks used unqualified `project_id` inside `EXISTS (SELECT 1 FROM ...)`
-- subqueries. Because the referenced parent tables also have a `project_id` column,
-- PostgreSQL bound both sides of `alias.project_id = project_id` to the inner parent
-- table alias (a self-comparison), failing to enforce same-project consistency
-- between the child row and its referenced parent row.
--
-- This migration atomically drops and recreates the 8 affected INSERT/UPDATE
-- policies (preserving their exact names) with explicit `public.<table>.<column>`
-- qualification for all outer-table references. It is safe to apply after
-- 20261205000001_initial_schema.sql and safe to reapply (idempotent).

begin;

-- 1. public.requirement_evidence (INSERT, UPDATE)
drop policy if exists "Users can create their own requirement evidence" on public.requirement_evidence;
create policy "Users can create their own requirement evidence"
  on public.requirement_evidence for insert
  with check (
    auth.uid() = public.requirement_evidence.owner_id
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
  using (auth.uid() = public.requirement_evidence.owner_id)
  with check (
    auth.uid() = public.requirement_evidence.owner_id
    and exists (
      select 1 from public.requirements r
      where r.id = public.requirement_evidence.requirement_id
        and r.project_id = public.requirement_evidence.project_id
        and r.owner_id = auth.uid()
    )
  );

-- 2. public.clarification_questions (INSERT, UPDATE)
drop policy if exists "Users can create their own clarification questions" on public.clarification_questions;
create policy "Users can create their own clarification questions"
  on public.clarification_questions for insert
  with check (
    auth.uid() = public.clarification_questions.owner_id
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
  using (auth.uid() = public.clarification_questions.owner_id)
  with check (
    auth.uid() = public.clarification_questions.owner_id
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

-- 3. public.clarification_responses (INSERT, UPDATE)
drop policy if exists "Users can create their own clarification responses" on public.clarification_responses;
create policy "Users can create their own clarification responses"
  on public.clarification_responses for insert
  with check (
    auth.uid() = public.clarification_responses.owner_id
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
  using (auth.uid() = public.clarification_responses.owner_id)
  with check (
    auth.uid() = public.clarification_responses.owner_id
    and exists (
      select 1 from public.clarification_questions q
      where q.id = public.clarification_responses.question_id
        and q.project_id = public.clarification_responses.project_id
        and q.owner_id = auth.uid()
    )
  );

-- 4. public.checklist_tasks (INSERT, UPDATE)
drop policy if exists "Users can create their own checklist tasks" on public.checklist_tasks;
create policy "Users can create their own checklist tasks"
  on public.checklist_tasks for insert
  with check (
    auth.uid() = public.checklist_tasks.owner_id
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
  using (auth.uid() = public.checklist_tasks.owner_id)
  with check (
    auth.uid() = public.checklist_tasks.owner_id
    and exists (
      select 1 from public.requirements r
      where r.id = public.checklist_tasks.requirement_id
        and r.project_id = public.checklist_tasks.project_id
        and r.owner_id = auth.uid()
    )
  );

commit;
