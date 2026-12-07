-- BriefReady B3 Migration 000002: Project Sources Catalog, Analysis Runs & Analysis Run Sources
-- Implements Milestone 1.2 durable source catalog, leased execution fencing,
-- mandatory Idempotency-Key tracking, and immutable run/source lineage.

-- 1. Project-level source catalog (retained for project lifetime)
create table if not exists public.project_sources (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  source_type text not null
    check (source_type in ('transcript', 'document', 'email', 'note', 'clarification')),
  source_label text not null
    check (char_length(btrim(source_label)) between 1 and 160),
  content_hash text not null check (char_length(btrim(content_hash)) > 0),
  raw_text text not null,
  char_count integer not null check (char_count >= 0),
  created_at timestamptz not null default timezone('utc', pg_catalog.now()),
  updated_at timestamptz not null default timezone('utc', pg_catalog.now()),
  constraint uq_project_sources_dedup
    unique (project_id, source_type, source_label, content_hash),
  constraint uq_project_sources_composite_ownership
    unique (id, project_id, owner_id)
);

create index if not exists idx_project_sources_project_id
  on public.project_sources(project_id, created_at desc);

create index if not exists idx_project_sources_owner_id
  on public.project_sources(owner_id);

create trigger trg_project_sources_updated_at
  before update on public.project_sources
  for each row execute function public.set_updated_at();

alter table public.project_sources enable row level security;

create policy "Users can view their own project sources"
  on public.project_sources for select
  to authenticated
  using (auth.uid() = owner_id);

create policy "Users can create their own project sources"
  on public.project_sources for insert
  to authenticated
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = public.project_sources.project_id
        and p.owner_id = auth.uid()
    )
  );

create policy "Users can update their own project sources"
  on public.project_sources for update
  to authenticated
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = public.project_sources.project_id
        and p.owner_id = auth.uid()
    )
  );

revoke delete on public.project_sources from authenticated;

-- 2. Analysis Runs (approved lifecycle: running | completed | failed)
create table if not exists public.analysis_runs (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete restrict,
  owner_id uuid not null references auth.users(id) on delete restrict,
  idempotency_key text not null
    check (char_length(idempotency_key) between 1 and 128),
  request_hash text not null
    check (char_length(btrim(request_hash)) > 0),
  reanalysis_mode text not null default 'append'
    check (reanalysis_mode in ('append', 'supersede_pending')),
  status text not null default 'running'
    check (status in ('running', 'completed', 'failed')),
  project_summary_used text,
  prompt_versions jsonb not null default '{}'::jsonb,
  model_name text not null,
  claim_token uuid,
  attempt_number integer not null default 1 check (attempt_number >= 1),
  lease_expires_at timestamptz,
  analysis_summary text,
  result_summary jsonb,
  error_code text,
  error_message text,
  started_at timestamptz default timezone('utc', pg_catalog.now()),
  completed_at timestamptz,
  created_at timestamptz not null default timezone('utc', pg_catalog.now()),
  updated_at timestamptz not null default timezone('utc', pg_catalog.now()),
  constraint uq_analysis_runs_project_owner_idempotency
    unique (project_id, owner_id, idempotency_key),
  constraint chk_analysis_runs_active_lease_required
    check (
      status <> 'running'
      or (claim_token is not null and lease_expires_at is not null)
    ),
  constraint chk_analysis_runs_terminal_completion_time
    check (
      (status = 'running' and completed_at is null)
      or (status in ('completed', 'failed') and completed_at is not null)
    )
);

create index if not exists idx_analysis_runs_project_created
  on public.analysis_runs(project_id, created_at desc);

create index if not exists idx_analysis_runs_owner_id
  on public.analysis_runs(owner_id);

create index if not exists idx_analysis_runs_running_lease
  on public.analysis_runs(status, lease_expires_at)
  where status = 'running';

create trigger trg_analysis_runs_updated_at
  before update on public.analysis_runs
  for each row execute function public.set_updated_at();

alter table public.analysis_runs enable row level security;

create policy "Users can view their own analysis runs"
  on public.analysis_runs for select
  to authenticated
  using (auth.uid() = owner_id);

create policy "Users can create their own analysis runs"
  on public.analysis_runs for insert
  to authenticated
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = public.analysis_runs.project_id
        and p.owner_id = auth.uid()
    )
  );

create policy "Users can update their own analysis runs"
  on public.analysis_runs for update
  to authenticated
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.projects p
      where p.id = public.analysis_runs.project_id
        and p.owner_id = auth.uid()
    )
  );

-- Analysis runs are immutable audit history; no authenticated deletion
revoke all on public.project_sources from anon;
revoke all on public.analysis_runs from anon;
revoke delete on public.analysis_runs from authenticated;

-- 3. Analysis Run Sources (immutable run-scoped source snapshots & slot keys)
create table if not exists public.analysis_run_sources (
  id uuid primary key default gen_random_uuid(),
  analysis_run_id uuid not null references public.analysis_runs(id) on delete restrict,
  project_source_id uuid not null,
  project_id uuid not null references public.projects(id) on delete restrict,
  owner_id uuid not null references auth.users(id) on delete restrict,
  source_temp_key text not null
    check (char_length(btrim(source_temp_key)) between 1 and 60),
  source_label text not null
    check (char_length(btrim(source_label)) between 1 and 140),
  source_type text not null
    check (source_type in ('transcript', 'document', 'email', 'note', 'clarification')),
  source_text text not null,
  character_count integer not null check (character_count >= 0),
  order_index integer not null check (order_index >= 0),
  created_at timestamptz not null default timezone('utc', pg_catalog.now()),
  constraint fk_analysis_run_sources_project_source_owned
    foreign key (project_source_id, project_id, owner_id)
    references public.project_sources(id, project_id, owner_id)
    on delete restrict,
  constraint uq_analysis_run_sources_run_temp_key
    unique (analysis_run_id, source_temp_key),
  constraint uq_analysis_run_sources_run_order
    unique (analysis_run_id, order_index),
  constraint uq_analysis_run_sources_evidence_composite
    unique (id, analysis_run_id, source_temp_key, project_id)
);

create unique index if not exists uq_analysis_run_sources_type_label
  on public.analysis_run_sources(analysis_run_id, source_type, lower(btrim(source_label)));

create index if not exists idx_analysis_run_sources_project_id
  on public.analysis_run_sources(project_id);

create index if not exists idx_analysis_run_sources_owner_id
  on public.analysis_run_sources(owner_id);

create index if not exists idx_analysis_run_sources_project_source_id
  on public.analysis_run_sources(project_source_id);

alter table public.analysis_run_sources enable row level security;

create policy "Users can view their own analysis run sources"
  on public.analysis_run_sources for select
  to authenticated
  using (auth.uid() = owner_id);

create policy "Users can create their own analysis run sources"
  on public.analysis_run_sources for insert
  to authenticated
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.analysis_runs r
      where r.id = public.analysis_run_sources.analysis_run_id
        and r.project_id = public.analysis_run_sources.project_id
        and r.owner_id = auth.uid()
    )
    and exists (
      select 1 from public.project_sources ps
      where ps.id = public.analysis_run_sources.project_source_id
        and ps.project_id = public.analysis_run_sources.project_id
        and ps.owner_id = auth.uid()
    )
  );

revoke all on public.analysis_run_sources from anon;
revoke update, delete on public.analysis_run_sources from authenticated;
