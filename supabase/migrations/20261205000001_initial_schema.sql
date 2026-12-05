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
