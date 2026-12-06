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
