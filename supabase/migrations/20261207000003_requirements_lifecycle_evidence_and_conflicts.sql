-- BriefReady B3 Migration 000003: Requirement Lifecycle, Evidence Provenance, Missing Info Join & Clarifications

-- 1. Reconcile public.requirements lifecycle, priority_band, lineage & duplicate/conflict metadata
do $$
declare
  c_name text;
begin
  select con.conname
  into c_name
  from pg_constraint con
  join pg_class rel on rel.oid = con.conrelid
  join pg_namespace nsp on nsp.oid = rel.relnamespace
  where nsp.nspname = 'public'
    and rel.relname = 'requirements'
    and con.contype = 'c'
    and pg_get_constraintdef(con.oid) ilike '%approval_status%';

  if c_name is not null then
    execute format('alter table public.requirements drop constraint %I', c_name);
  end if;
end $$;

alter table public.requirements
  add constraint chk_requirements_approval_status
    check (approval_status in ('pending', 'approved', 'rejected', 'needs_revision', 'superseded')),
  add column if not exists priority_band text,
  add column if not exists factor_rationales jsonb,
  add column if not exists analysis_run_id uuid references public.analysis_runs(id) on delete restrict,
  add column if not exists ambiguity_notes text,
  add column if not exists superseded_by_run_id uuid references public.analysis_runs(id) on delete restrict,
  add column if not exists superseded_at timestamptz,
  add column if not exists conflicts_with_requirement_id uuid references public.requirements(id) on delete set null,
  add column if not exists conflict_kind text,
  add column if not exists conflict_note text;

-- Safe backfill of priority_band for any pre-existing requirements
-- Matches src/lib/scoring/importance.ts thresholds (>= 8 critical, >= 6 high, >= 4 medium, < 4 low)
update public.requirements
set priority_band = case
  when weighted_importance_score >= 8 then 'critical'
  when weighted_importance_score >= 6 then 'high'
  when weighted_importance_score >= 4 then 'medium'
  else 'low'
end
where priority_band is null;

alter table public.requirements
  alter column priority_band set default 'medium',
  alter column priority_band set not null,
  add constraint chk_requirements_priority_band
    check (priority_band in ('low', 'medium', 'high', 'critical')),
  add constraint chk_requirements_superseded_lineage
    check (
      (approval_status = 'superseded' and superseded_by_run_id is not null and superseded_at is not null)
      or (approval_status <> 'superseded' and superseded_by_run_id is null and superseded_at is null)
    ),
  add constraint chk_requirements_conflict_metadata
    check (
      (conflicts_with_requirement_id is null and conflict_kind is null and conflict_note is null)
      or (
        conflicts_with_requirement_id is not null
        and conflicts_with_requirement_id <> id
        and conflict_kind in ('duplicate_candidate', 'contradiction_candidate')
      )
    );

create index if not exists idx_requirements_analysis_run_id
  on public.requirements(analysis_run_id)
  where analysis_run_id is not null;

create index if not exists idx_requirements_superseded_by_run_id
  on public.requirements(superseded_by_run_id)
  where superseded_by_run_id is not null;

create index if not exists idx_requirements_conflicts_with_id
  on public.requirements(conflicts_with_requirement_id)
  where conflicts_with_requirement_id is not null;

create index if not exists idx_requirements_active_denominator
  on public.requirements(project_id, approval_status)
  where approval_status not in ('rejected', 'superseded');

create or replace function public.enforce_requirement_lifecycle_invariants()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_conflict_project uuid;
  v_conflict_owner uuid;
  v_supersede_run_project uuid;
  v_supersede_run_owner uuid;
begin
  if new.conflicts_with_requirement_id is not null then
    select r.project_id, r.owner_id
    into v_conflict_project, v_conflict_owner
    from public.requirements r
    where r.id = new.conflicts_with_requirement_id;

    if v_conflict_project is null or v_conflict_project <> new.project_id or v_conflict_owner <> new.owner_id then
      raise exception 'Conflict target requirement must belong to the same owned project.';
    end if;
  end if;

  if new.approval_status = 'superseded' then
    if tg_op = 'INSERT' then
      raise exception 'Requirements cannot be inserted directly in superseded state.';
    end if;

    if old.approval_status not in ('pending', 'needs_revision') then
      raise exception 'Only pending or needs_revision requirements can be superseded (current status: %).', old.approval_status;
    end if;

    if pg_catalog.current_setting('briefready.allow_system_supersede', true) <> 'true' then
      raise exception 'Superseded status is system-managed and may only be applied by re-analysis supersession.';
    end if;

    select ar.project_id, ar.owner_id
    into v_supersede_run_project, v_supersede_run_owner
    from public.analysis_runs ar
    where ar.id = new.superseded_by_run_id;

    if v_supersede_run_project is null or v_supersede_run_project <> new.project_id or v_supersede_run_owner <> new.owner_id then
      raise exception 'Superseding analysis_run must belong to the same owned project.';
    end if;
  end if;

  -- Preserve deterministic material-edit approval reset when a developer modifies an approved requirement
  if tg_op = 'UPDATE' and old.approval_status = 'approved' and new.approval_status = 'approved' then
    if new.title is distinct from old.title
       or new.description is distinct from old.description
       or new.category is distinct from old.category
       or new.classification is distinct from old.classification then
      new.approval_status = 'pending';
      new.approved_by = null;
      new.approved_at = null;
    end if;
  end if;

  if new.approval_status = 'approved' and new.approved_at is null then
    new.approved_at = timezone('utc', pg_catalog.now());
  elsif new.approval_status <> 'approved' then
    new.approved_by = null;
    new.approved_at = null;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_requirements_lifecycle_invariants on public.requirements;
create trigger trg_requirements_lifecycle_invariants
  before insert or update on public.requirements
  for each row execute function public.enforce_requirement_lifecycle_invariants();

-- 2. Reconcile public.missing_information & add normalized missing_information_requirements
alter table public.missing_information
  add column if not exists analysis_run_id uuid references public.analysis_runs(id) on delete restrict,
  add column if not exists suggested_question text,
  add column if not exists resolution_note text,
  add column if not exists resolved_at timestamptz;

create index if not exists idx_missing_info_analysis_run_id
  on public.missing_information(analysis_run_id)
  where analysis_run_id is not null;

create table if not exists public.missing_information_requirements (
  missing_info_id uuid not null references public.missing_information(id) on delete cascade,
  requirement_id uuid not null references public.requirements(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default timezone('utc', pg_catalog.now()),
  primary key (missing_info_id, requirement_id)
);

create index if not exists idx_mir_requirement_id
  on public.missing_information_requirements(requirement_id);
create index if not exists idx_mir_project_id
  on public.missing_information_requirements(project_id);
create index if not exists idx_mir_owner_id
  on public.missing_information_requirements(owner_id);

-- Backfill normalized join table safely from legacy related_requirement_ids array
insert into public.missing_information_requirements (
  missing_info_id,
  requirement_id,
  project_id,
  owner_id
)
select
  m.id,
  r.id,
  m.project_id,
  m.owner_id
from public.missing_information m
cross join lateral unnest(m.related_requirement_ids) as linked(req_id)
join public.requirements r
  on r.id = linked.req_id
 and r.project_id = m.project_id
 and r.owner_id = m.owner_id
on conflict (missing_info_id, requirement_id) do nothing;

alter table public.missing_information_requirements enable row level security;

revoke all on public.missing_information_requirements from anon;
revoke update on public.missing_information_requirements from authenticated;

create policy "Users can view their own missing information links"
  on public.missing_information_requirements for select
  to authenticated
  using (auth.uid() = owner_id);

create policy "Users can create their own missing information links"
  on public.missing_information_requirements for insert
  to authenticated
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.missing_information m
      where m.id = public.missing_information_requirements.missing_info_id
        and m.project_id = public.missing_information_requirements.project_id
        and m.owner_id = auth.uid()
    )
    and exists (
      select 1 from public.requirements r
      where r.id = public.missing_information_requirements.requirement_id
        and r.project_id = public.missing_information_requirements.project_id
        and r.owner_id = auth.uid()
    )
  );

create policy "Users can delete their own missing information links"
  on public.missing_information_requirements for delete
  to authenticated
  using (auth.uid() = owner_id);

-- 3. Reconcile clarification_questions & clarification_responses
alter table public.clarification_questions
  add column if not exists analysis_run_id uuid references public.analysis_runs(id) on delete restrict,
  add column if not exists associated_requirement_ids uuid[] not null default '{}';

update public.clarification_questions
set associated_requirement_ids = array[requirement_id]
where requirement_id is not null
  and cardinality(associated_requirement_ids) = 0;

create index if not exists idx_clarification_questions_analysis_run_id
  on public.clarification_questions(analysis_run_id)
  where analysis_run_id is not null;

alter table public.clarification_responses
  add column if not exists evidence_target_requirement_ids uuid[] not null default '{}';

alter table public.clarification_responses
  add constraint chk_clarification_responses_targets_require_approved
    check (review_status = 'approved' or cardinality(evidence_target_requirement_ids) = 0);

-- 4. Reconcile requirement_evidence provenance invariants
alter table public.requirement_evidence
  add column if not exists analysis_run_id uuid references public.analysis_runs(id) on delete restrict,
  add column if not exists analysis_run_source_id uuid references public.analysis_run_sources(id) on delete restrict,
  add column if not exists source_temp_key text,
  add column if not exists project_source_id uuid references public.project_sources(id) on delete restrict,
  add column if not exists clarification_response_id uuid references public.clarification_responses(id) on delete restrict,
  add column if not exists start_offset integer,
  add column if not exists end_offset integer;

alter table public.requirement_evidence
  add constraint fk_requirement_evidence_run_source_slot
    foreign key (analysis_run_source_id, analysis_run_id, source_temp_key, project_id)
    references public.analysis_run_sources(id, analysis_run_id, source_temp_key, project_id)
    on delete restrict,
  add constraint chk_requirement_evidence_offsets
    check (
      (start_offset is null or start_offset >= 0)
      and (end_offset is null or end_offset >= 0)
      and (start_offset is null or end_offset is null or end_offset >= start_offset)
    ),
  add constraint chk_requirement_evidence_ai_provenance_all_or_none
    check (
      (
        analysis_run_id is null
        and analysis_run_source_id is null
        and source_temp_key is null
        and project_source_id is null
      )
      or (
        analysis_run_id is not null
        and analysis_run_source_id is not null
        and source_temp_key is not null
        and char_length(btrim(source_temp_key)) between 1 and 60
        and clarification_response_id is null
      )
    ),
  add constraint chk_requirement_evidence_clarification_provenance
    check (
      clarification_response_id is null
      or (
        source_type = 'clarification'
        and analysis_run_id is null
        and analysis_run_source_id is null
        and source_temp_key is null
        and project_source_id is null
      )
    ),
  -- Added NOT VALID so pre-existing legacy rows are preserved untouched while every new/updated row is enforced
  add constraint chk_requirement_evidence_clarification_requires_response
    check (
      source_type <> 'clarification'
      or clarification_response_id is not null
      or (
        analysis_run_id is not null
        and analysis_run_source_id is not null
        and source_temp_key is not null
      )
    ) not valid;

create unique index if not exists uq_requirement_evidence_clarification_target
  on public.requirement_evidence(clarification_response_id, requirement_id)
  where clarification_response_id is not null;

create index if not exists idx_evidence_analysis_run_id
  on public.requirement_evidence(analysis_run_id)
  where analysis_run_id is not null;

create index if not exists idx_evidence_analysis_run_source_id
  on public.requirement_evidence(analysis_run_source_id)
  where analysis_run_source_id is not null;

create index if not exists idx_evidence_clarification_response_id
  on public.requirement_evidence(clarification_response_id)
  where clarification_response_id is not null;

create or replace function public.enforce_requirement_evidence_provenance()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_resp_project_id uuid;
  v_resp_owner_id uuid;
  v_resp_review_status text;
begin
  if new.clarification_response_id is not null then
    select cr.project_id, cr.owner_id, cr.review_status
    into v_resp_project_id, v_resp_owner_id, v_resp_review_status
    from public.clarification_responses cr
    where cr.id = new.clarification_response_id;

    if v_resp_project_id is null
       or v_resp_project_id <> new.project_id
       or v_resp_owner_id <> new.owner_id then
      raise exception 'Clarification evidence response must belong to the same owned project.';
    end if;

    if v_resp_review_status <> 'approved' then
      raise exception 'Only developer-approved clarification responses can become requirement evidence (current review_status: %).', v_resp_review_status;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_requirement_evidence_provenance on public.requirement_evidence;
create trigger trg_requirement_evidence_provenance
  before insert or update on public.requirement_evidence
  for each row execute function public.enforce_requirement_evidence_provenance();
