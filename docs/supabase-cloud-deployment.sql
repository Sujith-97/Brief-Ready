-- ============================================================================
-- BriefReady â€” Supabase Cloud Combined Deployment Script
-- Target: Fresh, empty Supabase PostgreSQL `public` schema
-- Execution Role: `postgres` (Supabase SQL Editor default)
-- Note: Contains the exact SQL statements of all 6 migrations in exact order.
--       Run once against a fresh database. Do not re-run out of order.
-- ============================================================================

-- ============================================================================
-- MIGRATION 1 of 6: 20261205000001_initial_schema.sql
-- ============================================================================
-- BriefReady Initial Cloud Schema (Supabase PostgreSQL)
-- Enforces strict user ownership via Row Level Security (RLS) on every table,
-- including parent-project ownership verification and checklist approval integrity.

create extension if not exists "pgcrypto";

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

-- 1. Projects
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  client_name text,
  summary text not null default '',
  raw_input_text text not null default '',
  status text not null default 'draft'
    check (status in ('draft', 'analyzing', 'awaiting_clarification', 'in_review', 'ready', 'archived')),
  readiness_score numeric(5, 2) check (readiness_score >= 0 and readiness_score <= 100),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_projects_owner_id on public.projects(owner_id);

create trigger trg_projects_updated_at
  before update on public.projects
  for each row execute function public.set_updated_at();

alter table public.projects enable row level security;

create policy "Users can view their own projects"
  on public.projects for select
  using (auth.uid() = owner_id);

create policy "Users can create their own projects"
  on public.projects for insert
  with check (auth.uid() = owner_id);

create policy "Users can update their own projects"
  on public.projects for update
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

create policy "Users can delete their own projects"
  on public.projects for delete
  using (auth.uid() = owner_id);

-- 2. Requirements
create table if not exists public.requirements (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  code text not null,
  title text not null,
  description text not null,
  category text not null
    check (category in ('functional', 'non_functional', 'technical', 'constraint', 'ux')),
  -- AI classification ("confirmed" is NOT developer "approved")
  classification text not null
    check (classification in ('confirmed', 'unclear')),
  -- Explicit human developer review state
  approval_status text not null default 'pending'
    check (approval_status in ('pending', 'approved', 'rejected', 'needs_revision')),
  scope_impact numeric(4, 2) not null check (scope_impact >= 0 and scope_impact <= 10),
  time_cost_impact numeric(4, 2) not null check (time_cost_impact >= 0 and time_cost_impact <= 10),
  dependency_impact numeric(4, 2) not null check (dependency_impact >= 0 and dependency_impact <= 10),
  urgency numeric(4, 2) not null check (urgency >= 0 and urgency <= 10),
  weighted_importance_score numeric(4, 2) not null check (weighted_importance_score >= 0 and weighted_importance_score <= 10),
  importance_rationale text,
  reviewer_notes text,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  unique (project_id, code)
);

create index if not exists idx_requirements_project_id on public.requirements(project_id);
create index if not exists idx_requirements_owner_id on public.requirements(owner_id);

create trigger trg_requirements_updated_at
  before update on public.requirements
  for each row execute function public.set_updated_at();

alter table public.requirements enable row level security;

create policy "Users can view their own requirements"
  on public.requirements for select
  using (auth.uid() = owner_id);

create policy "Users can create their own requirements"
  on public.requirements for insert
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = project_id and p.owner_id = auth.uid()
    )
  );

create policy "Users can update their own requirements"
  on public.requirements for update
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = project_id and p.owner_id = auth.uid()
    )
  );

create policy "Users can delete their own requirements"
  on public.requirements for delete
  using (auth.uid() = owner_id);

-- 3. Requirement Source Evidence
create table if not exists public.requirement_evidence (
  id uuid primary key default gen_random_uuid(),
  requirement_id uuid not null references public.requirements(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  source_type text not null
    check (source_type in ('transcript', 'document', 'email', 'note', 'clarification')),
  source_label text not null,
  excerpt text not null,
  location_hint text,
  confidence_note text,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_evidence_requirement_id on public.requirement_evidence(requirement_id);
create index if not exists idx_evidence_owner_id on public.requirement_evidence(owner_id);

alter table public.requirement_evidence enable row level security;

create policy "Users can view their own requirement evidence"
  on public.requirement_evidence for select
  using (auth.uid() = owner_id);

create policy "Users can create their own requirement evidence"
  on public.requirement_evidence for insert
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.requirements r
      where r.id = requirement_id
        and r.project_id = project_id
        and r.owner_id = auth.uid()
    )
  );

create policy "Users can update their own requirement evidence"
  on public.requirement_evidence for update
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.requirements r
      where r.id = requirement_id
        and r.project_id = project_id
        and r.owner_id = auth.uid()
    )
  );

create policy "Users can delete their own requirement evidence"
  on public.requirement_evidence for delete
  using (auth.uid() = owner_id);

-- 4. Missing Information (separate from Requirements)
create table if not exists public.missing_information (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  description text not null,
  impact_summary text not null,
  severity text not null check (severity in ('low', 'medium', 'high', 'critical')),
  status text not null default 'open'
    check (status in ('open', 'clarification_requested', 'resolved', 'dismissed')),
  related_requirement_ids uuid[] not null default '{}',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_missing_info_project_id on public.missing_information(project_id);
create index if not exists idx_missing_info_owner_id on public.missing_information(owner_id);

create trigger trg_missing_info_updated_at
  before update on public.missing_information
  for each row execute function public.set_updated_at();

alter table public.missing_information enable row level security;

create policy "Users can view their own missing information"
  on public.missing_information for select
  using (auth.uid() = owner_id);

create policy "Users can create their own missing information"
  on public.missing_information for insert
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = project_id and p.owner_id = auth.uid()
    )
  );

create policy "Users can update their own missing information"
  on public.missing_information for update
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = project_id and p.owner_id = auth.uid()
    )
  );

create policy "Users can delete their own missing information"
  on public.missing_information for delete
  using (auth.uid() = owner_id);

-- 5. Clarification Questions
create table if not exists public.clarification_questions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  missing_info_id uuid references public.missing_information(id) on delete set null,
  requirement_id uuid references public.requirements(id) on delete set null,
  question text not null,
  context text not null default '',
  recipient_role text,
  status text not null default 'draft'
    check (status in ('draft', 'sent', 'answered_pending_review', 'accepted', 'rejected')),
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_clarification_questions_project_id on public.clarification_questions(project_id);
create index if not exists idx_clarification_questions_owner_id on public.clarification_questions(owner_id);

create trigger trg_clarification_questions_updated_at
  before update on public.clarification_questions
  for each row execute function public.set_updated_at();

alter table public.clarification_questions enable row level security;

create policy "Users can view their own clarification questions"
  on public.clarification_questions for select
  using (auth.uid() = owner_id);

create policy "Users can create their own clarification questions"
  on public.clarification_questions for insert
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = project_id and p.owner_id = auth.uid()
    )
    and (
      missing_info_id is null
      or exists (
        select 1 from public.missing_information m
        where m.id = missing_info_id and m.project_id = project_id and m.owner_id = auth.uid()
      )
    )
    and (
      requirement_id is null
      or exists (
        select 1 from public.requirements r
        where r.id = requirement_id and r.project_id = project_id and r.owner_id = auth.uid()
      )
    )
  );

create policy "Users can update their own clarification questions"
  on public.clarification_questions for update
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = project_id and p.owner_id = auth.uid()
    )
    and (
      missing_info_id is null
      or exists (
        select 1 from public.missing_information m
        where m.id = missing_info_id and m.project_id = project_id and m.owner_id = auth.uid()
      )
    )
    and (
      requirement_id is null
      or exists (
        select 1 from public.requirements r
        where r.id = requirement_id and r.project_id = project_id and r.owner_id = auth.uid()
      )
    )
  );

create policy "Users can delete their own clarification questions"
  on public.clarification_questions for delete
  using (auth.uid() = owner_id);

-- 6. Clarification Responses (require developer review)
create table if not exists public.clarification_responses (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.clarification_questions(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  responder_name text,
  response_text text not null,
  submitted_at timestamptz not null default timezone('utc', now()),
  review_status text not null default 'pending_review'
    check (review_status in ('pending_review', 'approved', 'rejected', 'needs_followup')),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  review_notes text
);

create index if not exists idx_clarification_responses_question_id on public.clarification_responses(question_id);
create index if not exists idx_clarification_responses_owner_id on public.clarification_responses(owner_id);

alter table public.clarification_responses enable row level security;

create policy "Users can view their own clarification responses"
  on public.clarification_responses for select
  using (auth.uid() = owner_id);

create policy "Users can create their own clarification responses"
  on public.clarification_responses for insert
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.clarification_questions q
      where q.id = question_id and q.project_id = project_id and q.owner_id = auth.uid()
    )
  );

create policy "Users can update their own clarification responses"
  on public.clarification_responses for update
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.clarification_questions q
      where q.id = question_id and q.project_id = project_id and q.owner_id = auth.uid()
    )
  );

create policy "Users can delete their own clarification responses"
  on public.clarification_responses for delete
  using (auth.uid() = owner_id);

-- 7. Requirement Briefs
create table if not exists public.requirement_briefs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  version integer not null default 1 check (version >= 1),
  status text not null default 'draft'
    check (status in ('draft', 'ready_for_review', 'finalized')),
  title text not null,
  summary text not null default '',
  sections jsonb not null default '[]'::jsonb,
  approved_requirement_ids uuid[] not null default '{}',
  unresolved_missing_info_ids uuid[] not null default '{}',
  generated_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_requirement_briefs_project_id on public.requirement_briefs(project_id);
create index if not exists idx_requirement_briefs_owner_id on public.requirement_briefs(owner_id);

create trigger trg_requirement_briefs_updated_at
  before update on public.requirement_briefs
  for each row execute function public.set_updated_at();

alter table public.requirement_briefs enable row level security;

create policy "Users can view their own briefs"
  on public.requirement_briefs for select
  using (auth.uid() = owner_id);

create policy "Users can create their own briefs"
  on public.requirement_briefs for insert
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = project_id and p.owner_id = auth.uid()
    )
  );

create policy "Users can update their own briefs"
  on public.requirement_briefs for update
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = project_id and p.owner_id = auth.uid()
    )
  );

create policy "Users can delete their own briefs"
  on public.requirement_briefs for delete
  using (auth.uid() = owner_id);

-- 8. Checklist Tasks (linked strictly to developer-approved requirements)
create table if not exists public.checklist_tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  requirement_id uuid not null references public.requirements(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  description text not null default '',
  status text not null default 'todo'
    check (status in ('todo', 'in_progress', 'blocked', 'done')),
  priority text not null default 'medium'
    check (priority in ('low', 'medium', 'high', 'critical')),
  importance_score numeric(4, 2) not null check (importance_score >= 0 and importance_score <= 10),
  assignee_name text,
  due_date date,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_checklist_tasks_project_id on public.checklist_tasks(project_id);
create index if not exists idx_checklist_tasks_requirement_id on public.checklist_tasks(requirement_id);
create index if not exists idx_checklist_tasks_owner_id on public.checklist_tasks(owner_id);

create or replace function public.enforce_checklist_requirement_approved()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  req_approval text;
  req_project_id uuid;
begin
  select approval_status, project_id
  into req_approval, req_project_id
  from public.requirements
  where id = new.requirement_id;

  if req_project_id is null or req_project_id <> new.project_id then
    raise exception 'Checklist task requirement must belong to the same project.';
  end if;

  if req_approval <> 'approved' then
    raise exception 'Only developer-approved requirements may generate checklist tasks (current status: %).', req_approval;
  end if;

  return new;
end;
$$;

create trigger trg_checklist_tasks_require_approved
  before insert or update of requirement_id, project_id on public.checklist_tasks
  for each row execute function public.enforce_checklist_requirement_approved();

create trigger trg_checklist_tasks_updated_at
  before update on public.checklist_tasks
  for each row execute function public.set_updated_at();

alter table public.checklist_tasks enable row level security;

create policy "Users can view their own checklist tasks"
  on public.checklist_tasks for select
  using (auth.uid() = owner_id);

create policy "Users can create their own checklist tasks"
  on public.checklist_tasks for insert
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.requirements r
      where r.id = requirement_id
        and r.project_id = project_id
        and r.owner_id = auth.uid()
    )
  );

create policy "Users can update their own checklist tasks"
  on public.checklist_tasks for update
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.requirements r
      where r.id = requirement_id
        and r.project_id = project_id
        and r.owner_id = auth.uid()
    )
  );

create policy "Users can delete their own checklist tasks"
  on public.checklist_tasks for delete
  using (auth.uid() = owner_id);

-- 9. Readiness Assessments (snapshots with explainable reasons)
create table if not exists public.readiness_assessments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  score numeric(5, 2) not null check (score >= 0 and score <= 100),
  status text not null check (status in ('not_ready', 'needs_clarification', 'partially_ready', 'ready')),
  is_brief_ready boolean not null default false,
  reasons jsonb not null default '[]'::jsonb,
  assessed_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_readiness_assessments_project_id on public.readiness_assessments(project_id);
create index if not exists idx_readiness_assessments_owner_id on public.readiness_assessments(owner_id);

alter table public.readiness_assessments enable row level security;

create policy "Users can view their own readiness assessments"
  on public.readiness_assessments for select
  using (auth.uid() = owner_id);

create policy "Users can create their own readiness assessments"
  on public.readiness_assessments for insert
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = project_id and p.owner_id = auth.uid()
    )
  );

create policy "Users can update their own readiness assessments"
  on public.readiness_assessments for update
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = project_id and p.owner_id = auth.uid()
    )
  );

create policy "Users can delete their own readiness assessments"
  on public.readiness_assessments for delete
  using (auth.uid() = owner_id);

-- ============================================================================
-- MIGRATION 2 of 6: 20261206000001_fix_rls_outer_column_qualification.sql
-- ============================================================================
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

-- ============================================================================
-- MIGRATION 3 of 6: 20261206000002_atomic_persistence_rpcs.sql
-- ============================================================================
-- BriefReady Phase 1: Atomic Persistence RPC Functions (SECURITY INVOKER)
--
-- Provides transactional PostgreSQL functions so multi-table writes
-- (requirements + requirement_evidence, and full AI analysis bundles)
-- succeed or roll back together in a single database transaction while
-- executing strictly under the caller's authenticated RLS policies.
--
-- Compatibility:
-- - Preserves 20261205000001_initial_schema.sql table constraints and triggers.
-- - Preserves 20261206000001_fix_rls_outer_column_qualification.sql RLS policies.
-- - Enforces SECURITY INVOKER and locked search_path = ''.
-- - Restricts EXECUTE to authenticated callers (revoked from PUBLIC and anon).
-- - Enforces approval_status = 'pending' on all newly created requirements.
-- - Allocates REQ-00N codes inside both RPCs under FOR UPDATE lock.

begin;

create or replace function public.create_requirements_with_evidence(
  p_project_id uuid,
  p_items jsonb
)
returns table (
  requirement_id uuid,
  code text
)
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid;
  v_project_lock integer;
  v_next_seq bigint := 1;
  v_assigned_code text;
  v_item jsonb;
  v_ev jsonb;
  v_req_id uuid;
  v_score_text text;
  v_score_num numeric;
  v_score_field text;
  v_max_batch constant integer := 200;
  v_max_evidence constant integer := 50;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_project_id is null then
    raise exception 'p_project_id is required.' using errcode = '22023';
  end if;

  if p_items is null or pg_catalog.jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'p_items must be a JSON array.' using errcode = '22023';
  end if;

  if pg_catalog.jsonb_array_length(p_items) > v_max_batch then
    raise exception 'p_items exceeds maximum batch size of %.', v_max_batch
      using errcode = '22023';
  end if;

  -- Pre-validate all payload items with NULL-safe checks before locking or inserting.
  for v_item in
    select value from pg_catalog.jsonb_array_elements(p_items)
  loop
    if v_item is null or pg_catalog.jsonb_typeof(v_item) is distinct from 'object' then
      raise exception 'Each requirement item in p_items must be a JSON object.'
        using errcode = '22023';
    end if;

    if (v_item ? 'code')
       and pg_catalog.jsonb_typeof(v_item->'code') is distinct from 'null' then
      if pg_catalog.jsonb_typeof(v_item->'code') is distinct from 'string'
         or pg_catalog.btrim(coalesce(v_item->>'code', '')) = '' then
        raise exception 'Requirement code must be a non-empty string when provided.'
          using errcode = '22023';
      end if;
    end if;

    if pg_catalog.jsonb_typeof(v_item->'title') is distinct from 'string'
       or pg_catalog.btrim(coalesce(v_item->>'title', '')) = '' then
      raise exception 'Requirement title must be a non-empty string.'
        using errcode = '22023';
    end if;

    if pg_catalog.jsonb_typeof(v_item->'description') is distinct from 'string'
       or pg_catalog.btrim(coalesce(v_item->>'description', '')) = '' then
      raise exception 'Requirement description must be a non-empty string.'
        using errcode = '22023';
    end if;

    if pg_catalog.jsonb_typeof(v_item->'category') is distinct from 'string'
       or coalesce(v_item->>'category', '') not in (
         'functional',
         'non_functional',
         'technical',
         'constraint',
         'ux'
       ) then
      raise exception 'Invalid requirement category.' using errcode = '22023';
    end if;

    if pg_catalog.jsonb_typeof(v_item->'classification') is distinct from 'string'
       or coalesce(v_item->>'classification', '') not in ('confirmed', 'unclear') then
      raise exception 'Invalid requirement classification.' using errcode = '22023';
    end if;

    -- New requirements created via RPC must always start in 'pending' approval_status.
    if (v_item ? 'approval_status')
       and pg_catalog.jsonb_typeof(v_item->'approval_status') is distinct from 'null' then
      if pg_catalog.jsonb_typeof(v_item->'approval_status') is distinct from 'string'
         or coalesce(v_item->>'approval_status', '') is distinct from 'pending' then
        raise exception 'New requirements must start with approval_status pending.'
          using errcode = '22023';
      end if;
    end if;

    if (v_item ? 'importance_rationale')
       and coalesce(pg_catalog.jsonb_typeof(v_item->'importance_rationale'), '') not in ('null', 'string') then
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
      if coalesce(pg_catalog.jsonb_typeof(v_item->v_score_field), '') not in ('number', 'string') then
        raise exception '% must be a numeric value between 0 and 10.', v_score_field
          using errcode = '22023';
      end if;

      v_score_text := pg_catalog.btrim(coalesce(v_item->>v_score_field, ''));
      if v_score_text = '' or v_score_text !~ '^-?[0-9]+(\.[0-9]+)?$' then
        raise exception '% has an invalid numeric format.', v_score_field
          using errcode = '22023';
      end if;

      v_score_num := v_score_text::numeric;
      if v_score_num is null or v_score_num < 0 or v_score_num > 10 then
        raise exception '% must be between 0 and 10.', v_score_field
          using errcode = '22023';
      end if;
    end loop;

    if (v_item ? 'evidence') then
      if pg_catalog.jsonb_typeof(v_item->'evidence') is distinct from 'array' then
        raise exception 'Requirement evidence must be a JSON array.'
          using errcode = '22023';
      end if;

      if pg_catalog.jsonb_array_length(v_item->'evidence') > v_max_evidence then
        raise exception 'Requirement evidence exceeds maximum size of %.', v_max_evidence
          using errcode = '22023';
      end if;

      for v_ev in
        select value from pg_catalog.jsonb_array_elements(v_item->'evidence')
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
    end if;
  end loop;

  -- Verify project ownership and acquire row-level update lock BEFORE reading existing codes
  -- so concurrent calls across both RPCs serialize REQ-00N allocation without collisions.
  select 1
  into v_project_lock
  from public.projects p
  where p.id = p_project_id
    and p.owner_id = v_uid
  for update;

  if not found then
    raise exception 'Project not found or access denied.' using errcode = '42501';
  end if;

  if pg_catalog.jsonb_array_length(p_items) = 0 then
    return;
  end if;

  -- Allocate authoritative REQ-00N sequence inside the FOR UPDATE transaction lock,
  -- ignoring any stale application-supplied code values.
  select coalesce(
    max((pg_catalog.substring(pg_catalog.upper(r.code), '^REQ-([0-9]{1,18})$'))::bigint),
    0
  ) + 1
  into v_next_seq
  from public.requirements r
  where r.project_id = p_project_id
    and r.owner_id = v_uid
    and pg_catalog.upper(r.code) ~ '^REQ-[0-9]{1,18}$';

  for v_item in
    select value from pg_catalog.jsonb_array_elements(p_items)
  loop
    v_assigned_code := case
      when v_next_seq < 1000 then 'REQ-' || pg_catalog.lpad(v_next_seq::text, 3, '0')
      else 'REQ-' || v_next_seq::text
    end;
    v_next_seq := v_next_seq + 1;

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
      importance_rationale
    )
    values (
      p_project_id,
      v_uid,
      v_assigned_code,
      pg_catalog.btrim(v_item->>'title'),
      v_item->>'description',
      v_item->>'category',
      v_item->>'classification',
      'pending',
      (pg_catalog.btrim(v_item->>'scope_impact'))::numeric(4, 2),
      (pg_catalog.btrim(v_item->>'time_cost_impact'))::numeric(4, 2),
      (pg_catalog.btrim(v_item->>'dependency_impact'))::numeric(4, 2),
      (pg_catalog.btrim(v_item->>'urgency'))::numeric(4, 2),
      (pg_catalog.btrim(v_item->>'weighted_importance_score'))::numeric(4, 2),
      v_item->>'importance_rationale'
    )
    returning id into v_req_id;

    if (v_item ? 'evidence') then
      for v_ev in
        select value from pg_catalog.jsonb_array_elements(v_item->'evidence')
      loop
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
          v_req_id,
          p_project_id,
          v_uid,
          v_ev->>'source_type',
          pg_catalog.btrim(v_ev->>'source_label'),
          v_ev->>'excerpt',
          v_ev->>'location_hint',
          v_ev->>'confidence_note'
        );
      end loop;
    end if;

    requirement_id := v_req_id;
    code := v_assigned_code;
    return next;
  end loop;
end;
$$;

create or replace function public.persist_project_analysis(
  p_project_id uuid,
  p_requirements jsonb,
  p_missing_info jsonb,
  p_clarifications jsonb,
  p_project_status text,
  p_analysis_summary text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid;
  v_project_lock integer;
  v_next_seq bigint := 1;
  v_assigned_code text;
  v_item jsonb;
  v_ev jsonb;
  v_rel_elem jsonb;
  v_temp_key text;
  v_target_key text;
  v_req_id uuid;
  v_gap_id uuid;
  v_clar_id uuid;
  v_declared_req_keys jsonb := '{}'::jsonb;
  v_declared_gap_keys jsonb := '{}'::jsonb;
  v_req_map jsonb := '{}'::jsonb;
  v_gap_map jsonb := '{}'::jsonb;
  v_req_ids uuid[] := '{}';
  v_gap_ids uuid[] := '{}';
  v_clar_ids uuid[] := '{}';
  v_related_req_ids uuid[];
  v_mapped_req_id uuid;
  v_mapped_gap_id uuid;
  v_missing_status text;
  v_score_text text;
  v_score_num numeric;
  v_score_field text;
  v_max_batch constant integer := 200;
  v_max_evidence constant integer := 50;
  v_max_related constant integer := 100;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_project_id is null then
    raise exception 'p_project_id is required.' using errcode = '22023';
  end if;

  if p_project_status is null
     or p_project_status not in (
       'draft',
       'analyzing',
       'awaiting_clarification',
       'in_review',
       'ready',
       'archived'
     ) then
    raise exception 'Invalid project status: %.', coalesce(p_project_status, '<null>')
      using errcode = '22023';
  end if;

  if p_requirements is null or pg_catalog.jsonb_typeof(p_requirements) is distinct from 'array' then
    raise exception 'p_requirements must be a JSON array.' using errcode = '22023';
  end if;

  if p_missing_info is null or pg_catalog.jsonb_typeof(p_missing_info) is distinct from 'array' then
    raise exception 'p_missing_info must be a JSON array.' using errcode = '22023';
  end if;

  if p_clarifications is null or pg_catalog.jsonb_typeof(p_clarifications) is distinct from 'array' then
    raise exception 'p_clarifications must be a JSON array.' using errcode = '22023';
  end if;

  if pg_catalog.jsonb_array_length(p_requirements) > v_max_batch then
    raise exception 'p_requirements exceeds maximum batch size of %.', v_max_batch
      using errcode = '22023';
  end if;

  if pg_catalog.jsonb_array_length(p_missing_info) > v_max_batch then
    raise exception 'p_missing_info exceeds maximum batch size of %.', v_max_batch
      using errcode = '22023';
  end if;

  if pg_catalog.jsonb_array_length(p_clarifications) > v_max_batch then
    raise exception 'p_clarifications exceeds maximum batch size of %.', v_max_batch
      using errcode = '22023';
  end if;

  -- Pre-validate all requirements with NULL-safe checks and register unique temp_keys before any writes.
  for v_item in
    select value from pg_catalog.jsonb_array_elements(p_requirements)
  loop
    if v_item is null or pg_catalog.jsonb_typeof(v_item) is distinct from 'object' then
      raise exception 'Each requirement item must be a JSON object.'
        using errcode = '22023';
    end if;

    if pg_catalog.jsonb_typeof(v_item->'temp_key') is distinct from 'string'
       or pg_catalog.btrim(coalesce(v_item->>'temp_key', '')) = '' then
      raise exception 'Each requirement item must specify a non-empty string temp_key.'
        using errcode = '22023';
    end if;

    v_temp_key := pg_catalog.btrim(v_item->>'temp_key');
    if v_declared_req_keys ? v_temp_key then
      raise exception 'Duplicate requirement temp_key: %.', v_temp_key
        using errcode = '22023';
    end if;
    v_declared_req_keys := v_declared_req_keys || pg_catalog.jsonb_build_object(v_temp_key, true);

    if (v_item ? 'code')
       and pg_catalog.jsonb_typeof(v_item->'code') is distinct from 'null' then
      if pg_catalog.jsonb_typeof(v_item->'code') is distinct from 'string'
         or pg_catalog.btrim(coalesce(v_item->>'code', '')) = '' then
        raise exception 'Requirement code must be a non-empty string when provided (temp_key: %).', v_temp_key
          using errcode = '22023';
      end if;
    end if;

    if pg_catalog.jsonb_typeof(v_item->'title') is distinct from 'string'
       or pg_catalog.btrim(coalesce(v_item->>'title', '')) = '' then
      raise exception 'Requirement title must be a non-empty string (temp_key: %).', v_temp_key
        using errcode = '22023';
    end if;

    if pg_catalog.jsonb_typeof(v_item->'description') is distinct from 'string'
       or pg_catalog.btrim(coalesce(v_item->>'description', '')) = '' then
      raise exception 'Requirement description must be a non-empty string (temp_key: %).', v_temp_key
        using errcode = '22023';
    end if;

    if pg_catalog.jsonb_typeof(v_item->'category') is distinct from 'string'
       or coalesce(v_item->>'category', '') not in (
         'functional',
         'non_functional',
         'technical',
         'constraint',
         'ux'
       ) then
      raise exception 'Invalid requirement category (temp_key: %).', v_temp_key
        using errcode = '22023';
    end if;

    if pg_catalog.jsonb_typeof(v_item->'classification') is distinct from 'string'
       or coalesce(v_item->>'classification', '') not in ('confirmed', 'unclear') then
      raise exception 'Invalid requirement classification (temp_key: %).', v_temp_key
        using errcode = '22023';
    end if;

    -- AI analysis outputs must never bypass developer approval; only 'pending' is permitted.
    if (v_item ? 'approval_status')
       and pg_catalog.jsonb_typeof(v_item->'approval_status') is distinct from 'null' then
      if pg_catalog.jsonb_typeof(v_item->'approval_status') is distinct from 'string'
         or coalesce(v_item->>'approval_status', '') is distinct from 'pending' then
        raise exception 'New requirements must start with approval_status pending (temp_key: %).', v_temp_key
          using errcode = '22023';
      end if;
    end if;

    if (v_item ? 'importance_rationale')
       and coalesce(pg_catalog.jsonb_typeof(v_item->'importance_rationale'), '') not in ('null', 'string') then
      raise exception 'importance_rationale must be a string or null (temp_key: %).', v_temp_key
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
      if coalesce(pg_catalog.jsonb_typeof(v_item->v_score_field), '') not in ('number', 'string') then
        raise exception '% must be a numeric value between 0 and 10 (temp_key: %).', v_score_field, v_temp_key
          using errcode = '22023';
      end if;

      v_score_text := pg_catalog.btrim(coalesce(v_item->>v_score_field, ''));
      if v_score_text = '' or v_score_text !~ '^-?[0-9]+(\.[0-9]+)?$' then
        raise exception '% has an invalid numeric format (temp_key: %).', v_score_field, v_temp_key
          using errcode = '22023';
      end if;

      v_score_num := v_score_text::numeric;
      if v_score_num is null or v_score_num < 0 or v_score_num > 10 then
        raise exception '% must be between 0 and 10 (temp_key: %).', v_score_field, v_temp_key
          using errcode = '22023';
      end if;
    end loop;

    if (v_item ? 'evidence') then
      if pg_catalog.jsonb_typeof(v_item->'evidence') is distinct from 'array' then
        raise exception 'Requirement evidence must be a JSON array (temp_key: %).', v_temp_key
          using errcode = '22023';
      end if;

      if pg_catalog.jsonb_array_length(v_item->'evidence') > v_max_evidence then
        raise exception 'Requirement evidence exceeds maximum size of % (temp_key: %).', v_max_evidence, v_temp_key
          using errcode = '22023';
      end if;

      for v_ev in
        select value from pg_catalog.jsonb_array_elements(v_item->'evidence')
      loop
        if v_ev is null or pg_catalog.jsonb_typeof(v_ev) is distinct from 'object' then
          raise exception 'Each evidence item must be a JSON object (temp_key: %).', v_temp_key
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
          raise exception 'Invalid evidence source_type (temp_key: %).', v_temp_key
            using errcode = '22023';
        end if;

        if pg_catalog.jsonb_typeof(v_ev->'source_label') is distinct from 'string'
           or pg_catalog.btrim(coalesce(v_ev->>'source_label', '')) = '' then
          raise exception 'Evidence source_label must be a non-empty string (temp_key: %).', v_temp_key
            using errcode = '22023';
        end if;

        if pg_catalog.jsonb_typeof(v_ev->'excerpt') is distinct from 'string'
           or pg_catalog.btrim(coalesce(v_ev->>'excerpt', '')) = '' then
          raise exception 'Evidence excerpt must be a non-empty string (temp_key: %).', v_temp_key
            using errcode = '22023';
        end if;

        if (v_ev ? 'location_hint')
           and coalesce(pg_catalog.jsonb_typeof(v_ev->'location_hint'), '') not in ('null', 'string') then
          raise exception 'Evidence location_hint must be a string or null (temp_key: %).', v_temp_key
            using errcode = '22023';
        end if;

        if (v_ev ? 'confidence_note')
           and coalesce(pg_catalog.jsonb_typeof(v_ev->'confidence_note'), '') not in ('null', 'string') then
          raise exception 'Evidence confidence_note must be a string or null (temp_key: %).', v_temp_key
            using errcode = '22023';
        end if;
      end loop;
    end if;
  end loop;

  -- Pre-validate all missing_information items, temp_key uniqueness, and requirement references.
  for v_item in
    select value from pg_catalog.jsonb_array_elements(p_missing_info)
  loop
    if v_item is null or pg_catalog.jsonb_typeof(v_item) is distinct from 'object' then
      raise exception 'Each missing_information item must be a JSON object.'
        using errcode = '22023';
    end if;

    if pg_catalog.jsonb_typeof(v_item->'temp_key') is distinct from 'string'
       or pg_catalog.btrim(coalesce(v_item->>'temp_key', '')) = '' then
      raise exception 'Each missing_information item must specify a non-empty string temp_key.'
        using errcode = '22023';
    end if;

    v_temp_key := pg_catalog.btrim(v_item->>'temp_key');
    if v_declared_gap_keys ? v_temp_key then
      raise exception 'Duplicate missing_information temp_key: %.', v_temp_key
        using errcode = '22023';
    end if;
    v_declared_gap_keys := v_declared_gap_keys || pg_catalog.jsonb_build_object(v_temp_key, true);

    if pg_catalog.jsonb_typeof(v_item->'title') is distinct from 'string'
       or pg_catalog.btrim(coalesce(v_item->>'title', '')) = '' then
      raise exception 'Missing information title must be a non-empty string (temp_key: %).', v_temp_key
        using errcode = '22023';
    end if;

    if pg_catalog.jsonb_typeof(v_item->'description') is distinct from 'string'
       or pg_catalog.btrim(coalesce(v_item->>'description', '')) = '' then
      raise exception 'Missing information description must be a non-empty string (temp_key: %).', v_temp_key
        using errcode = '22023';
    end if;

    if pg_catalog.jsonb_typeof(v_item->'impact_summary') is distinct from 'string'
       or pg_catalog.btrim(coalesce(v_item->>'impact_summary', '')) = '' then
      raise exception 'Missing information impact_summary must be a non-empty string (temp_key: %).', v_temp_key
        using errcode = '22023';
    end if;

    if pg_catalog.jsonb_typeof(v_item->'severity') is distinct from 'string'
       or coalesce(v_item->>'severity', '') not in ('low', 'medium', 'high', 'critical') then
      raise exception 'Invalid missing_information severity (temp_key: %).', v_temp_key
        using errcode = '22023';
    end if;

    if (v_item ? 'status')
       and pg_catalog.jsonb_typeof(v_item->'status') is distinct from 'null' then
      if pg_catalog.jsonb_typeof(v_item->'status') is distinct from 'string'
         or coalesce(v_item->>'status', '') not in (
           'open',
           'clarification_requested',
           'resolved',
           'dismissed'
         ) then
        raise exception 'Invalid missing_information status (temp_key: %).', v_temp_key
          using errcode = '22023';
      end if;
    end if;

    if (v_item ? 'related_requirement_temp_keys') then
      if pg_catalog.jsonb_typeof(v_item->'related_requirement_temp_keys') is distinct from 'array' then
        raise exception 'related_requirement_temp_keys must be a JSON array (temp_key: %).', v_temp_key
          using errcode = '22023';
      end if;

      if pg_catalog.jsonb_array_length(v_item->'related_requirement_temp_keys') > v_max_related then
        raise exception 'related_requirement_temp_keys exceeds maximum size of % (temp_key: %).', v_max_related, v_temp_key
          using errcode = '22023';
      end if;

      for v_rel_elem in
        select value from pg_catalog.jsonb_array_elements(v_item->'related_requirement_temp_keys')
      loop
        if v_rel_elem is null
           or pg_catalog.jsonb_typeof(v_rel_elem) is distinct from 'string'
           or pg_catalog.btrim(coalesce(v_rel_elem #>> '{}', '')) = '' then
          raise exception 'Each related_requirement_temp_keys entry must be a non-empty string (temp_key: %).', v_temp_key
            using errcode = '22023';
        end if;

        v_target_key := pg_catalog.btrim(v_rel_elem #>> '{}');
        if not (v_declared_req_keys ? v_target_key) then
          raise exception 'Missing information (%) references unknown requirement temp_key: %.', v_temp_key, v_target_key
            using errcode = '22023';
        end if;
      end loop;
    end if;
  end loop;

  -- Pre-validate all clarification questions and resolve target temp_keys strictly.
  for v_item in
    select value from pg_catalog.jsonb_array_elements(p_clarifications)
  loop
    if v_item is null or pg_catalog.jsonb_typeof(v_item) is distinct from 'object' then
      raise exception 'Each clarification item must be a JSON object.'
        using errcode = '22023';
    end if;

    if pg_catalog.jsonb_typeof(v_item->'question') is distinct from 'string'
       or pg_catalog.btrim(coalesce(v_item->>'question', '')) = '' then
      raise exception 'Clarification question must be a non-empty string.'
        using errcode = '22023';
    end if;

    if (v_item ? 'context')
       and coalesce(pg_catalog.jsonb_typeof(v_item->'context'), '') not in ('null', 'string') then
      raise exception 'Clarification context must be a string or null.'
        using errcode = '22023';
    end if;

    if (v_item ? 'recipient_role')
       and coalesce(pg_catalog.jsonb_typeof(v_item->'recipient_role'), '') not in ('null', 'string') then
      raise exception 'Clarification recipient_role must be a string or null.'
        using errcode = '22023';
    end if;

    if (v_item ? 'target_missing_decision_temp_key')
       and pg_catalog.jsonb_typeof(v_item->'target_missing_decision_temp_key') is distinct from 'null' then
      if pg_catalog.jsonb_typeof(v_item->'target_missing_decision_temp_key') is distinct from 'string'
         or pg_catalog.btrim(coalesce(v_item->>'target_missing_decision_temp_key', '')) = '' then
        raise exception 'target_missing_decision_temp_key must be a non-empty string or null.'
          using errcode = '22023';
      end if;

      v_target_key := pg_catalog.btrim(v_item->>'target_missing_decision_temp_key');
      if not (v_declared_gap_keys ? v_target_key) then
        raise exception 'Clarification references unknown missing_information temp_key: %.', v_target_key
          using errcode = '22023';
      end if;
    end if;

    if (v_item ? 'target_requirement_temp_key')
       and pg_catalog.jsonb_typeof(v_item->'target_requirement_temp_key') is distinct from 'null' then
      if pg_catalog.jsonb_typeof(v_item->'target_requirement_temp_key') is distinct from 'string'
         or pg_catalog.btrim(coalesce(v_item->>'target_requirement_temp_key', '')) = '' then
        raise exception 'target_requirement_temp_key must be a non-empty string or null.'
          using errcode = '22023';
      end if;

      v_target_key := pg_catalog.btrim(v_item->>'target_requirement_temp_key');
      if not (v_declared_req_keys ? v_target_key) then
        raise exception 'Clarification references unknown requirement temp_key: %.', v_target_key
          using errcode = '22023';
      end if;
    end if;
  end loop;

  -- Verify ownership and lock the project row BEFORE reading existing codes so concurrent
  -- analysis transactions serialize code allocation and never collide on stale app-side REQ-00N.
  select 1
  into v_project_lock
  from public.projects p
  where p.id = p_project_id
    and p.owner_id = v_uid
  for update;

  if not found then
    raise exception 'Project not found or access denied.' using errcode = '42501';
  end if;

  -- Allocate authoritative REQ-00N sequence inside the FOR UPDATE transaction lock.
  if pg_catalog.jsonb_array_length(p_requirements) > 0 then
    select coalesce(
      max((pg_catalog.substring(pg_catalog.upper(r.code), '^REQ-([0-9]{1,18})$'))::bigint),
      0
    ) + 1
    into v_next_seq
    from public.requirements r
    where r.project_id = p_project_id
      and r.owner_id = v_uid
      and pg_catalog.upper(r.code) ~ '^REQ-[0-9]{1,18}$';
  end if;

  -- 1. Requirements + Evidence
  for v_item in
    select value from pg_catalog.jsonb_array_elements(p_requirements)
  loop
    v_temp_key := pg_catalog.btrim(v_item->>'temp_key');
    v_assigned_code := case
      when v_next_seq < 1000 then 'REQ-' || pg_catalog.lpad(v_next_seq::text, 3, '0')
      else 'REQ-' || v_next_seq::text
    end;
    v_next_seq := v_next_seq + 1;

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
      importance_rationale
    )
    values (
      p_project_id,
      v_uid,
      v_assigned_code,
      pg_catalog.btrim(v_item->>'title'),
      v_item->>'description',
      v_item->>'category',
      v_item->>'classification',
      'pending',
      (pg_catalog.btrim(v_item->>'scope_impact'))::numeric(4, 2),
      (pg_catalog.btrim(v_item->>'time_cost_impact'))::numeric(4, 2),
      (pg_catalog.btrim(v_item->>'dependency_impact'))::numeric(4, 2),
      (pg_catalog.btrim(v_item->>'urgency'))::numeric(4, 2),
      (pg_catalog.btrim(v_item->>'weighted_importance_score'))::numeric(4, 2),
      v_item->>'importance_rationale'
    )
    returning id into v_req_id;

    v_req_ids := pg_catalog.array_append(v_req_ids, v_req_id);
    v_req_map := v_req_map || pg_catalog.jsonb_build_object(v_temp_key, v_req_id::text);

    if (v_item ? 'evidence') then
      for v_ev in
        select value from pg_catalog.jsonb_array_elements(v_item->'evidence')
      loop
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
          v_req_id,
          p_project_id,
          v_uid,
          v_ev->>'source_type',
          pg_catalog.btrim(v_ev->>'source_label'),
          v_ev->>'excerpt',
          v_ev->>'location_hint',
          v_ev->>'confidence_note'
        );
      end loop;
    end if;
  end loop;

  -- 2. Missing Information (separate from Requirements)
  for v_item in
    select value from pg_catalog.jsonb_array_elements(p_missing_info)
  loop
    v_temp_key := pg_catalog.btrim(v_item->>'temp_key');
    v_missing_status := coalesce(nullif(v_item->>'status', ''), 'open');
    v_related_req_ids := '{}';

    if (v_item ? 'related_requirement_temp_keys') then
      for v_rel_elem in
        select value from pg_catalog.jsonb_array_elements(v_item->'related_requirement_temp_keys')
      loop
        v_target_key := pg_catalog.btrim(v_rel_elem #>> '{}');
        if not (v_req_map ? v_target_key) then
          raise exception 'Missing information (%) references unresolved requirement temp_key: %.', v_temp_key, v_target_key
            using errcode = '22023';
        end if;

        v_mapped_req_id := (v_req_map->>v_target_key)::uuid;
        if not (v_mapped_req_id = any(v_related_req_ids)) then
          v_related_req_ids := pg_catalog.array_append(v_related_req_ids, v_mapped_req_id);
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
      related_requirement_ids
    )
    values (
      p_project_id,
      v_uid,
      pg_catalog.btrim(v_item->>'title'),
      v_item->>'description',
      v_item->>'impact_summary',
      v_item->>'severity',
      v_missing_status,
      v_related_req_ids
    )
    returning id into v_gap_id;

    v_gap_ids := pg_catalog.array_append(v_gap_ids, v_gap_id);
    v_gap_map := v_gap_map || pg_catalog.jsonb_build_object(v_temp_key, v_gap_id::text);
  end loop;

  -- 3. Clarification Questions
  for v_item in
    select value from pg_catalog.jsonb_array_elements(p_clarifications)
  loop
    v_mapped_gap_id := null;
    if (v_item ? 'target_missing_decision_temp_key')
       and pg_catalog.jsonb_typeof(v_item->'target_missing_decision_temp_key') is distinct from 'null' then
      v_target_key := pg_catalog.btrim(v_item->>'target_missing_decision_temp_key');
      if not (v_gap_map ? v_target_key) then
        raise exception 'Clarification references unresolved missing_information temp_key: %.', v_target_key
          using errcode = '22023';
      end if;
      v_mapped_gap_id := (v_gap_map->>v_target_key)::uuid;
    end if;

    v_mapped_req_id := null;
    if (v_item ? 'target_requirement_temp_key')
       and pg_catalog.jsonb_typeof(v_item->'target_requirement_temp_key') is distinct from 'null' then
      v_target_key := pg_catalog.btrim(v_item->>'target_requirement_temp_key');
      if not (v_req_map ? v_target_key) then
        raise exception 'Clarification references unresolved requirement temp_key: %.', v_target_key
          using errcode = '22023';
      end if;
      v_mapped_req_id := (v_req_map->>v_target_key)::uuid;
    end if;

    insert into public.clarification_questions (
      project_id,
      owner_id,
      missing_info_id,
      requirement_id,
      question,
      context,
      recipient_role,
      status
    )
    values (
      p_project_id,
      v_uid,
      v_mapped_gap_id,
      v_mapped_req_id,
      pg_catalog.btrim(v_item->>'question'),
      coalesce(v_item->>'context', ''),
      v_item->>'recipient_role',
      'draft'
    )
    returning id into v_clar_id;

    v_clar_ids := pg_catalog.array_append(v_clar_ids, v_clar_id);
  end loop;

  -- 4. Update project status (and summary only when currently empty)
  update public.projects
  set
    status = p_project_status,
    summary = case
      when nullif(pg_catalog.btrim(summary), '') is null
           and nullif(pg_catalog.btrim(p_analysis_summary), '') is not null
        then p_analysis_summary
      else summary
    end
  where id = p_project_id
    and owner_id = v_uid;

  if not found then
    raise exception 'Project not found or access denied.' using errcode = '42501';
  end if;

  return pg_catalog.jsonb_build_object(
    'requirementIds', pg_catalog.to_jsonb(v_req_ids),
    'missingInfoIds', pg_catalog.to_jsonb(v_gap_ids),
    'clarificationQuestionIds', pg_catalog.to_jsonb(v_clar_ids)
  );
end;
$$;

-- Explicit least-privilege EXECUTE permissions (exact signatures).
revoke execute on function public.create_requirements_with_evidence(uuid, jsonb) from public;
revoke execute on function public.create_requirements_with_evidence(uuid, jsonb) from anon;
grant execute on function public.create_requirements_with_evidence(uuid, jsonb) to authenticated;

revoke execute on function public.persist_project_analysis(uuid, jsonb, jsonb, jsonb, text, text) from public;
revoke execute on function public.persist_project_analysis(uuid, jsonb, jsonb, jsonb, text, text) from anon;
grant execute on function public.persist_project_analysis(uuid, jsonb, jsonb, jsonb, text, text) to authenticated;

commit;

-- ============================================================================
-- MIGRATION 4 of 6: 20261206000003_requirements_security_boundary.sql
-- ============================================================================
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

-- ============================================================================
-- MIGRATION 5 of 6: 20261206000004_brief_versioning_and_locks.sql
-- ============================================================================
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

-- ============================================================================
-- MIGRATION 6 of 6: 20261206000005_source_analysis_runs_and_integrity.sql
-- ============================================================================
-- BriefReady Phase 3: Source Analysis Run Traceability & Missing-Info Resolution Notes
--
-- Additive migration:
-- - Adds `public.analysis_runs` so repeated source-material analyses never silently
--   lose historical `source_text`, `source_label`, `source_type`, verification findings,
--   grounding metadata, or created requirement links.
-- - Adds nullable `resolution_note` on `public.missing_information` for manual
--   resolution/dismissal auditability.
-- - Enforces RLS on `public.analysis_runs` matching all other owner-scoped tables.

begin;

create table if not exists public.analysis_runs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  source_type text not null
    check (source_type in ('transcript', 'document', 'email', 'note', 'clarification')),
  source_label text not null,
  source_text text not null,
  analysis_summary text not null default '',
  verification_report jsonb not null default '{}'::jsonb,
  grounding_report jsonb not null default '{}'::jsonb,
  created_requirement_ids uuid[] not null default '{}',
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_analysis_runs_project_id
  on public.analysis_runs(project_id);
create index if not exists idx_analysis_runs_owner_id
  on public.analysis_runs(owner_id);

alter table public.analysis_runs enable row level security;

create policy "Users can view their own analysis runs"
  on public.analysis_runs for select
  using (auth.uid() = owner_id);

create policy "Users can create their own analysis runs"
  on public.analysis_runs for insert
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = project_id and p.owner_id = auth.uid()
    )
  );

create policy "Users can update their own analysis runs"
  on public.analysis_runs for update
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = project_id and p.owner_id = auth.uid()
    )
  );

create policy "Users can delete their own analysis runs"
  on public.analysis_runs for delete
  using (auth.uid() = owner_id);

revoke all on table public.analysis_runs from public, anon;
grant select, insert, update, delete on table public.analysis_runs to authenticated;

alter table public.missing_information
  add column if not exists resolution_note text;

commit;
