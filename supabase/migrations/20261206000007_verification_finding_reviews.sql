-- BriefReady: Pass 2 Verification Finding Reviews & Exact-Grounded Missed-Requirement Promotion
--
-- Additive & idempotent/self-repairing migration:
-- - Creates or verifies `public.verification_finding_reviews` with all expected columns,
--   `reviewed_at` defaulting to `pg_catalog.now()`, and `unique (analysis_run_id, finding_kind, finding_index)`
--   to preserve auditability and prevent duplicate promotion or double-review.
-- - Adds `public.can_dismiss_verification_finding(...)` (SECURITY INVOKER, `set search_path = ''`)
--   and drops/recreates the RLS policies idempotently so dismissals must target an existing,
--   valid JSON object element within the owning user's stored `analysis_runs.verification_report`.
-- - Drops any stale 17-argument overload of `public.promote_verification_missed_requirement` and
--   creates `public.promote_verification_missed_requirement(uuid, integer, numeric, numeric, numeric, numeric, numeric, text)`
--   (SECURITY DEFINER, `set search_path = ''`) which independently verifies run & project ownership,
--   reads stored `missedRequirements[p_finding_index]` and `source_text` directly from `public.analysis_runs`,
--   enforces EXACT substring matching (case-, internal-whitespace-, and quote-sensitive after
--   leading/trailing whitespace trimming, minimum 8 characters), prevents duplicate promotion,
--   allocates `REQ-00N` under a project `FOR UPDATE` lock using `pg_catalog.regexp_match(...)`,
--   inserts a `pending` requirement + exact trimmed evidence + audit review row atomically,
--   and safely appends to `analysis_runs.created_requirement_ids`.

begin;

create table if not exists public.verification_finding_reviews (
  id uuid primary key default gen_random_uuid(),
  analysis_run_id uuid not null references public.analysis_runs(id) on delete cascade,
  project_id uuid not null references public.projects(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  finding_kind text not null
    check (
      finding_kind in (
        'missed_requirement',
        'contradiction',
        'unsupported_assumption',
        'incorrect_interpretation',
        'missing_evidence',
        'importance_classification_flag'
      )
    ),
  finding_index integer not null check (finding_index >= 0),
  action text not null check (action in ('promoted', 'dismissed')),
  promoted_requirement_id uuid references public.requirements(id) on delete set null,
  reason text,
  reviewed_by uuid not null references auth.users(id) on delete cascade,
  reviewed_at timestamptz not null default pg_catalog.now(),
  unique (analysis_run_id, finding_kind, finding_index),
  check (
    (action = 'dismissed' and reason is not null and pg_catalog.btrim(reason) <> '')
    or action = 'promoted'
  )
);

-- Verify schema compatibility if the table already existed from an earlier execution;
-- fail loudly on incompatible schemas and repair missing default/unique constraints.
do $$
declare
  v_missing_col_count integer;
  v_has_unique_target boolean;
begin
  select count(*)
  into v_missing_col_count
  from (
    values
      ('id'),
      ('analysis_run_id'),
      ('project_id'),
      ('owner_id'),
      ('finding_kind'),
      ('finding_index'),
      ('action'),
      ('promoted_requirement_id'),
      ('reason'),
      ('reviewed_by'),
      ('reviewed_at')
  ) as expected(col_name)
  where not exists (
    select 1
    from pg_catalog.pg_attribute a
    where a.attrelid = 'public.verification_finding_reviews'::regclass
      and a.attname = expected.col_name
      and a.attnum > 0
      and not a.attisdropped
  );

  if v_missing_col_count > 0 then
    raise exception 'Existing public.verification_finding_reviews table is missing expected columns and cannot be safely repaired.'
      using errcode = '42P07';
  end if;

  select exists (
    select 1
    from pg_catalog.pg_constraint c
    where c.conrelid = 'public.verification_finding_reviews'::regclass
      and c.contype = 'u'
      and (
        select pg_catalog.array_agg(a.attname::text order by u.ord)
        from pg_catalog.unnest(c.conkey) with ordinality as u(attnum, ord)
        join pg_catalog.pg_attribute a
          on a.attrelid = c.conrelid
         and a.attnum = u.attnum
      ) = array['analysis_run_id', 'finding_kind', 'finding_index']
  )
  into v_has_unique_target;

  if not v_has_unique_target then
    alter table public.verification_finding_reviews
      add constraint uq_verification_finding_reviews_target
      unique (analysis_run_id, finding_kind, finding_index);
  end if;
end
$$;

alter table public.verification_finding_reviews
  alter column reviewed_at set default pg_catalog.now();

create index if not exists idx_verification_reviews_run_id
  on public.verification_finding_reviews(analysis_run_id);
create index if not exists idx_verification_reviews_project_id
  on public.verification_finding_reviews(project_id);
create index if not exists idx_verification_reviews_owner_id
  on public.verification_finding_reviews(owner_id);

-- Validates that a dismissal targets an authentic stored verification finding object
-- belonging to the authenticated caller's analysis_run and project.
create or replace function public.can_dismiss_verification_finding(
  p_analysis_run_id uuid,
  p_project_id uuid,
  p_finding_kind text,
  p_finding_index integer
)
returns boolean
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_uid uuid;
  v_report_key text;
  v_verification_report jsonb;
  v_finding_array jsonb;
  v_finding jsonb;
begin
  v_uid := auth.uid();
  if v_uid is null then
    return false;
  end if;

  if p_analysis_run_id is null
     or p_project_id is null
     or p_finding_index is null
     or p_finding_index < 0 then
    return false;
  end if;

  v_report_key := case p_finding_kind
    when 'missed_requirement' then 'missedRequirements'
    when 'contradiction' then 'contradictions'
    when 'unsupported_assumption' then 'unsupportedAssumptions'
    when 'incorrect_interpretation' then 'incorrectInterpretations'
    when 'missing_evidence' then 'missingEvidence'
    when 'importance_classification_flag' then 'importanceClassificationFlags'
    else null
  end;

  if v_report_key is null then
    return false;
  end if;

  select ar.verification_report
  into v_verification_report
  from public.analysis_runs ar
  join public.projects p on p.id = ar.project_id
  where ar.id = p_analysis_run_id
    and ar.project_id = p_project_id
    and ar.owner_id = v_uid
    and p.owner_id = v_uid;

  if not found then
    return false;
  end if;

  if v_verification_report is null
     or pg_catalog.jsonb_typeof(v_verification_report) is distinct from 'object' then
    return false;
  end if;

  v_finding_array := v_verification_report->v_report_key;
  if v_finding_array is null
     or pg_catalog.jsonb_typeof(v_finding_array) is distinct from 'array' then
    return false;
  end if;

  if p_finding_index >= pg_catalog.jsonb_array_length(v_finding_array) then
    return false;
  end if;

  v_finding := v_finding_array->p_finding_index;
  if v_finding is null
     or pg_catalog.jsonb_typeof(v_finding) is distinct from 'object'
     or v_finding = '{}'::jsonb then
    return false;
  end if;

  return true;
end;
$$;

revoke execute on function public.can_dismiss_verification_finding(
  uuid,
  uuid,
  text,
  integer
) from public, anon;

grant execute on function public.can_dismiss_verification_finding(
  uuid,
  uuid,
  text,
  integer
) to authenticated;

alter table public.verification_finding_reviews enable row level security;

drop policy if exists "Users can view their own verification reviews"
  on public.verification_finding_reviews;
create policy "Users can view their own verification reviews"
  on public.verification_finding_reviews for select
  using (auth.uid() = owner_id);

-- Direct client inserts are allowed only for immutable, verified dismissals; promotions
-- must execute atomically through `promote_verification_missed_requirement`.
drop policy if exists "Users can record their own verification dismissals"
  on public.verification_finding_reviews;
create policy "Users can record their own verification dismissals"
  on public.verification_finding_reviews for insert
  with check (
    auth.uid() = public.verification_finding_reviews.owner_id
    and auth.uid() = public.verification_finding_reviews.reviewed_by
    and action = 'dismissed'
    and promoted_requirement_id is null
    and nullif(pg_catalog.btrim(reason, E' \t\r\n\f\v'), '') is not null
    and public.can_dismiss_verification_finding(
      public.verification_finding_reviews.analysis_run_id,
      public.verification_finding_reviews.project_id,
      public.verification_finding_reviews.finding_kind,
      public.verification_finding_reviews.finding_index
    )
  );

revoke all on table public.verification_finding_reviews from public, anon;
grant select, insert on table public.verification_finding_reviews to authenticated;

-- Remove any legacy 17-argument overload created by earlier drafts so only the
-- hardened, DB-grounded 8-argument SECURITY DEFINER function exists.
drop function if exists public.promote_verification_missed_requirement(
  uuid,
  integer,
  text,
  text,
  text,
  text,
  numeric,
  numeric,
  numeric,
  numeric,
  numeric,
  text,
  text,
  text,
  text,
  text,
  text
);

create or replace function public.promote_verification_missed_requirement(
  p_analysis_run_id uuid,
  p_finding_index integer,
  p_scope_impact numeric default 5,
  p_time_cost_impact numeric default 5,
  p_dependency_impact numeric default 5,
  p_urgency numeric default 5,
  p_weighted_importance_score numeric default 5,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid;
  v_project_id uuid;
  v_source_type text;
  v_source_label text;
  v_source_text text;
  v_verification_report jsonb;
  v_missed_array jsonb;
  v_finding jsonb;
  v_title text;
  v_description text;
  v_category text;
  v_classification text;
  v_evidence_excerpt text;
  v_trimmed_excerpt text;
  v_finding_reason text;
  v_expected_weighted numeric(4, 2);
  v_existing_action text;
  v_next_seq bigint := 1;
  v_assigned_code text;
  v_req_id uuid;
  v_review_id uuid;
  v_confidence_note text;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if p_analysis_run_id is null then
    raise exception 'p_analysis_run_id is required.' using errcode = '22023';
  end if;

  if p_finding_index is null or p_finding_index < 0 then
    raise exception 'p_finding_index must be a non-negative integer.' using errcode = '22023';
  end if;

  if p_scope_impact is null or not (p_scope_impact >= 0 and p_scope_impact <= 10)
     or p_time_cost_impact is null or not (p_time_cost_impact >= 0 and p_time_cost_impact <= 10)
     or p_dependency_impact is null or not (p_dependency_impact >= 0 and p_dependency_impact <= 10)
     or p_urgency is null or not (p_urgency >= 0 and p_urgency <= 10)
     or p_weighted_importance_score is null or not (p_weighted_importance_score >= 0 and p_weighted_importance_score <= 10) then
    raise exception 'Importance scores must be finite numbers between 0 and 10.' using errcode = '22023';
  end if;

  v_expected_weighted := pg_catalog.round(
    (p_scope_impact * 0.40 + p_time_cost_impact * 0.25 + p_dependency_impact * 0.25 + p_urgency * 0.10)::numeric,
    2
  );
  if pg_catalog.abs(pg_catalog.round(p_weighted_importance_score, 2) - v_expected_weighted) > 0.02 then
    raise exception 'Weighted importance score does not match submitted importance factors.'
      using errcode = '22023';
  end if;

  -- Lock owning project row and verify analysis_run & project ownership.
  select
    ar.project_id,
    ar.source_type,
    ar.source_label,
    ar.source_text,
    ar.verification_report
  into
    v_project_id,
    v_source_type,
    v_source_label,
    v_source_text,
    v_verification_report
  from public.analysis_runs ar
  join public.projects p on p.id = ar.project_id
  where ar.id = p_analysis_run_id
    and ar.owner_id = v_uid
    and p.owner_id = v_uid
  for update of p;

  if not found then
    raise exception 'Analysis run not found or access denied.' using errcode = '42501';
  end if;

  if v_source_type is null
     or v_source_type not in ('transcript', 'document', 'email', 'note', 'clarification') then
    raise exception 'Stored analysis run has invalid source_type.' using errcode = 'P0001';
  end if;

  if v_source_label is null or pg_catalog.btrim(v_source_label, E' \t\r\n\f\v') = '' then
    raise exception 'Stored analysis run has empty source_label.' using errcode = 'P0001';
  end if;

  if v_source_text is null or pg_catalog.btrim(v_source_text, E' \t\r\n\f\v') = '' then
    raise exception 'Stored analysis run source_text is null or empty.' using errcode = 'P0001';
  end if;

  -- Validate stored Pass 2 verification_report and extract trusted finding at p_finding_index.
  if v_verification_report is null
     or pg_catalog.jsonb_typeof(v_verification_report) is distinct from 'object'
     or pg_catalog.jsonb_typeof(v_verification_report->'missedRequirements') is distinct from 'array' then
    raise exception 'Stored verification report does not contain missedRequirements.'
      using errcode = 'P0001';
  end if;

  v_missed_array := v_verification_report->'missedRequirements';
  if p_finding_index >= pg_catalog.jsonb_array_length(v_missed_array) then
    raise exception 'Requested missed requirement finding index % does not exist.', p_finding_index
      using errcode = '22023';
  end if;

  v_finding := v_missed_array->p_finding_index;
  if v_finding is null or pg_catalog.jsonb_typeof(v_finding) is distinct from 'object' then
    raise exception 'Stored missed requirement finding must be a JSON object.'
      using errcode = 'P0001';
  end if;

  if pg_catalog.jsonb_typeof(v_finding->'title') is distinct from 'string'
     or pg_catalog.btrim(coalesce(v_finding->>'title', ''), E' \t\r\n\f\v') = '' then
    raise exception 'Stored missed requirement title must be a non-empty string.'
      using errcode = 'P0001';
  end if;
  v_title := pg_catalog.btrim(v_finding->>'title', E' \t\r\n\f\v');

  if pg_catalog.jsonb_typeof(v_finding->'description') is distinct from 'string'
     or pg_catalog.btrim(coalesce(v_finding->>'description', ''), E' \t\r\n\f\v') = '' then
    raise exception 'Stored missed requirement description must be a non-empty string.'
      using errcode = 'P0001';
  end if;
  v_description := v_finding->>'description';

  if pg_catalog.jsonb_typeof(v_finding->'category') is distinct from 'string'
     or coalesce(v_finding->>'category', '') not in (
       'functional',
       'non_functional',
       'technical',
       'constraint',
       'ux'
     ) then
    raise exception 'Stored missed requirement has invalid category.' using errcode = 'P0001';
  end if;
  v_category := v_finding->>'category';

  if pg_catalog.jsonb_typeof(v_finding->'suggestedClassification') is distinct from 'string'
     or coalesce(v_finding->>'suggestedClassification', '') not in ('confirmed', 'unclear') then
    raise exception 'Stored missed requirement has invalid suggestedClassification.'
      using errcode = 'P0001';
  end if;
  v_classification := v_finding->>'suggestedClassification';

  if pg_catalog.jsonb_typeof(v_finding->'evidenceExcerpt') is distinct from 'string' then
    raise exception 'Stored missed requirement must include a string evidenceExcerpt.'
      using errcode = 'P0001';
  end if;
  v_evidence_excerpt := v_finding->>'evidenceExcerpt';
  v_trimmed_excerpt := pg_catalog.btrim(v_evidence_excerpt, E' \t\r\n\f\v');
  v_finding_reason := nullif(pg_catalog.btrim(coalesce(v_finding->>'reason', ''), E' \t\r\n\f\v'), '');

  -- Enforce EXACT substring grounding against original stored source_text (case-,
  -- internal-whitespace-, and quote-sensitive; only leading/trailing whitespace trimmed).
  if pg_catalog.char_length(v_trimmed_excerpt) < 8 then
    raise exception 'Missed requirement evidence excerpt must be at least 8 characters after trimming.'
      using errcode = 'P0001';
  end if;

  if pg_catalog.strpos(v_source_text, v_trimmed_excerpt) = 0 then
    raise exception 'Missed requirement evidence excerpt does not match the stored source text as an exact substring.'
      using errcode = 'P0001';
  end if;

  -- Prevent duplicate promotion or re-review of the same finding.
  select vfr.action
  into v_existing_action
  from public.verification_finding_reviews vfr
  where vfr.analysis_run_id = p_analysis_run_id
    and vfr.finding_kind = 'missed_requirement'
    and vfr.finding_index = p_finding_index;

  if found then
    raise exception 'This missed requirement finding has already been %.', v_existing_action
      using errcode = '23505';
  end if;

  if exists (
    select 1
    from public.requirements r
    where r.project_id = v_project_id
      and pg_catalog.lower(pg_catalog.btrim(r.title, E' \t\r\n\f\v')) = pg_catalog.lower(v_title)
  ) then
    raise exception 'A requirement with this title already exists in the project.'
      using errcode = '23505';
  end if;

  -- Allocate next REQ-00N code under the project FOR UPDATE lock.
  select coalesce(
    max(
      case
        when pg_catalog.btrim(r.code) ~ '^REQ-[0-9]{1,18}$'
          then ((pg_catalog.regexp_match(pg_catalog.btrim(r.code), '^REQ-([0-9]{1,18})$'))[1])::bigint
        else 0
      end
    ),
    0
  ) + 1
  into v_next_seq
  from public.requirements r
  where r.project_id = v_project_id;

  v_assigned_code := case
    when v_next_seq < 1000
      then 'REQ-' || pg_catalog.lpad(v_next_seq::text, 3, '0')
    else 'REQ-' || v_next_seq::text
  end;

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
    v_project_id,
    v_uid,
    v_assigned_code,
    v_title,
    v_description,
    v_category,
    v_classification,
    'pending',
    pg_catalog.round(p_scope_impact, 2),
    pg_catalog.round(p_time_cost_impact, 2),
    pg_catalog.round(p_dependency_impact, 2),
    pg_catalog.round(p_urgency, 2),
    v_expected_weighted,
    v_finding_reason
  )
  returning id into v_req_id;

  v_confidence_note := coalesce(
    nullif(pg_catalog.btrim(coalesce(p_reason, ''), E' \t\r\n\f\v'), ''),
    'Promoted from Pass 2 verification finding (#' || p_finding_index::text || '); pending developer approval.'
  );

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
    v_project_id,
    v_uid,
    v_source_type,
    pg_catalog.btrim(v_source_label, E' \t\r\n\f\v'),
    v_trimmed_excerpt,
    null,
    v_confidence_note
  );

  insert into public.verification_finding_reviews (
    analysis_run_id,
    project_id,
    owner_id,
    finding_kind,
    finding_index,
    action,
    promoted_requirement_id,
    reason,
    reviewed_by
  )
  values (
    p_analysis_run_id,
    v_project_id,
    v_uid,
    'missed_requirement',
    p_finding_index,
    'promoted',
    v_req_id,
    nullif(pg_catalog.btrim(coalesce(p_reason, ''), E' \t\r\n\f\v'), ''),
    v_uid
  )
  returning id into v_review_id;

  update public.analysis_runs
  set created_requirement_ids = pg_catalog.array_append(
    coalesce(created_requirement_ids, '{}'::uuid[]),
    v_req_id
  )
  where id = p_analysis_run_id
    and owner_id = v_uid;

  return pg_catalog.jsonb_build_object(
    'requirementId', v_req_id,
    'reviewId', v_review_id,
    'code', v_assigned_code
  );
end;
$$;

revoke execute on function public.promote_verification_missed_requirement(
  uuid,
  integer,
  numeric,
  numeric,
  numeric,
  numeric,
  numeric,
  text
) from public, anon;

grant execute on function public.promote_verification_missed_requirement(
  uuid,
  integer,
  numeric,
  numeric,
  numeric,
  numeric,
  numeric,
  text
) to authenticated;

commit;
