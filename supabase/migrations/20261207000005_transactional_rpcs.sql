-- BriefReady B3 Migration 000005: Transactional & Fenced RPC Functions
-- Every SECURITY DEFINER function pins search_path = '', validates auth.uid(),
-- enforces ownership (404 semantics via ERRCODE 'P0002' or explicit conflict tags),
-- and keeps all Gemini execution outside PostgreSQL transactions and locks.

-- 1. Claim or reclaim an analysis run with mandatory idempotency and lease fencing
create or replace function public.claim_analysis_run(
  p_project_id uuid,
  p_idempotency_key text,
  p_request_hash text,
  p_reanalysis_mode text default 'append',
  p_model_name text default '',
  p_prompt_versions jsonb default '{}'::jsonb,
  p_sources jsonb default '[]'::jsonb,
  p_lease_seconds integer default 300
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := timezone('utc', pg_catalog.now());
  v_project public.projects%rowtype;
  v_run public.analysis_runs%rowtype;
  v_inserted_run_id uuid;
  v_claim_token uuid;
  v_lease_expires_at timestamptz;
  v_lease_secs integer;
  v_next_attempt integer;
  v_src_row record;
  v_src jsonb;
  v_src_idx integer;
  v_src_temp_key text;
  v_src_type text;
  v_src_label text;
  v_src_text text;
  v_src_hash text;
  v_char_count integer;
  v_project_source_id uuid;
  v_sources_out jsonb;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  if p_idempotency_key is null or pg_catalog.char_length(pg_catalog.btrim(p_idempotency_key)) not between 1 and 128 then
    raise exception '[VALIDATION_ERROR] Idempotency-Key must be between 1 and 128 characters.';
  end if;

  if p_request_hash is null or pg_catalog.char_length(pg_catalog.btrim(p_request_hash)) = 0 then
    raise exception '[VALIDATION_ERROR] Request hash is required.';
  end if;

  if p_reanalysis_mode not in ('append', 'supersede_pending') then
    raise exception '[VALIDATION_ERROR] Invalid reanalysisMode: %.', p_reanalysis_mode;
  end if;

  if jsonb_typeof(p_sources) <> 'array' or jsonb_array_length(p_sources) not between 1 and 10 then
    raise exception '[VALIDATION_ERROR] Analysis runs require between 1 and 10 sources.';
  end if;

  v_lease_secs := pg_catalog.least(pg_catalog.greatest(coalesce(p_lease_seconds, 300), 30), 1800);

  select p.*
  into v_project
  from public.projects p
  where p.id = p_project_id
    and p.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Requested project was not found.' using errcode = 'P0002';
  end if;

  if v_project.status = 'archived' then
    raise exception '[CONFLICT] Archived projects cannot start new analysis runs.';
  end if;

  v_claim_token := pg_catalog.gen_random_uuid();
  v_lease_expires_at := v_now + pg_catalog.make_interval(secs => v_lease_secs);

  insert into public.analysis_runs (
    project_id,
    owner_id,
    idempotency_key,
    request_hash,
    reanalysis_mode,
    status,
    project_summary_used,
    prompt_versions,
    model_name,
    claim_token,
    attempt_number,
    lease_expires_at,
    started_at
  )
  values (
    p_project_id,
    v_user_id,
    pg_catalog.btrim(p_idempotency_key),
    p_request_hash,
    p_reanalysis_mode,
    'running',
    nullif(pg_catalog.btrim(v_project.summary), ''),
    coalesce(p_prompt_versions, '{}'::jsonb),
    coalesce(nullif(pg_catalog.btrim(p_model_name), ''), 'gemini'),
    v_claim_token,
    1,
    v_lease_expires_at,
    v_now
  )
  on conflict (project_id, owner_id, idempotency_key) do nothing
  returning id into v_inserted_run_id;

  select ar.*
  into v_run
  from public.analysis_runs ar
  where ar.project_id = p_project_id
    and ar.owner_id = v_user_id
    and ar.idempotency_key = pg_catalog.btrim(p_idempotency_key)
  for update;

  if v_inserted_run_id is not null then
    for v_src_row in
      select value as item, (ordinality - 1)::integer as idx
      from jsonb_array_elements(p_sources) with ordinality
    loop
      v_src := v_src_row.item;
      v_src_idx := v_src_row.idx;
      v_src_temp_key := pg_catalog.btrim(coalesce(v_src->>'sourceTempKey', ''));
      v_src_type := coalesce(nullif(pg_catalog.btrim(v_src->>'sourceType'), ''), 'document');
      v_src_label := pg_catalog.btrim(coalesce(v_src->>'sourceLabel', 'Client Input'));
      v_src_text := pg_catalog.btrim(coalesce(v_src->>'sourceText', ''));
      v_char_count := pg_catalog.char_length(v_src_text);
      v_src_hash := coalesce(nullif(pg_catalog.btrim(v_src->>'contentHash'), ''), pg_catalog.md5(v_src_text));

      insert into public.project_sources (
        project_id,
        owner_id,
        source_type,
        source_label,
        content_hash,
        raw_text,
        char_count
      )
      values (
        p_project_id,
        v_user_id,
        v_src_type,
        v_src_label,
        v_src_hash,
        v_src_text,
        v_char_count
      )
      on conflict (project_id, source_type, source_label, content_hash)
      do update set updated_at = v_now
      returning id into v_project_source_id;

      insert into public.analysis_run_sources (
        analysis_run_id,
        project_source_id,
        project_id,
        owner_id,
        source_temp_key,
        source_label,
        source_type,
        source_text,
        character_count,
        order_index
      )
      values (
        v_run.id,
        v_project_source_id,
        p_project_id,
        v_user_id,
        v_src_temp_key,
        v_src_label,
        v_src_type,
        v_src_text,
        v_char_count,
        v_src_idx::integer
      );
    end loop;

    if v_project.status = 'draft' then
      update public.projects
      set status = 'analyzing'
      where id = p_project_id;
    end if;

    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', ars.id,
          'analysisRunId', ars.analysis_run_id,
          'projectSourceId', ars.project_source_id,
          'sourceTempKey', ars.source_temp_key,
          'sourceLabel', ars.source_label,
          'sourceType', ars.source_type,
          'characterCount', ars.character_count,
          'orderIndex', ars.order_index,
          'createdAt', ars.created_at
        )
        order by ars.order_index
      ),
      '[]'::jsonb
    )
    into v_sources_out
    from public.analysis_run_sources ars
    where ars.analysis_run_id = v_run.id;

    return jsonb_build_object(
      'replayed', false,
      'runId', v_run.id,
      'projectId', v_run.project_id,
      'status', v_run.status,
      'reanalysisMode', v_run.reanalysis_mode,
      'attemptNumber', v_run.attempt_number,
      'claimToken', v_run.claim_token,
      'leaseExpiresAt', v_run.lease_expires_at,
      'projectName', v_project.name,
      'projectSummary', coalesce(v_run.project_summary_used, v_project.summary),
      'sources', v_sources_out
    );
  end if;

  if v_run.request_hash <> p_request_hash then
    raise exception '[CONFLICT] Idempotency-Key cannot be reused with a different request payload.';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', ars.id,
        'analysisRunId', ars.analysis_run_id,
        'projectSourceId', ars.project_source_id,
        'sourceTempKey', ars.source_temp_key,
        'sourceLabel', ars.source_label,
        'sourceType', ars.source_type,
        'characterCount', ars.character_count,
        'orderIndex', ars.order_index,
        'createdAt', ars.created_at
      )
      order by ars.order_index
    ),
    '[]'::jsonb
  )
  into v_sources_out
  from public.analysis_run_sources ars
  where ars.analysis_run_id = v_run.id;

  if v_run.status = 'completed' then
    return jsonb_build_object(
      'replayed', true,
      'runId', v_run.id,
      'projectId', v_run.project_id,
      'status', v_run.status,
      'reanalysisMode', v_run.reanalysis_mode,
      'attemptNumber', v_run.attempt_number,
      'claimToken', null,
      'leaseExpiresAt', null,
      'analysisSummary', v_run.analysis_summary,
      'resultSummary', v_run.result_summary,
      'projectName', v_project.name,
      'projectSummary', coalesce(v_run.project_summary_used, v_project.summary),
      'sources', v_sources_out
    );
  end if;

  if v_run.status = 'running' and v_run.lease_expires_at is not null and v_run.lease_expires_at > v_now then
    raise exception '[CONFLICT] Analysis run % is currently executing with an active lease.', v_run.id;
  end if;

  -- Reclaim failed run or expired-lease running run with monotonic attempt_number & fresh claim_token
  v_next_attempt := v_run.attempt_number + 1;
  v_claim_token := pg_catalog.gen_random_uuid();
  v_lease_expires_at := v_now + pg_catalog.make_interval(secs => v_lease_secs);

  update public.analysis_runs
  set status = 'running',
      attempt_number = v_next_attempt,
      claim_token = v_claim_token,
      lease_expires_at = v_lease_expires_at,
      error_code = null,
      error_message = null,
      started_at = v_now,
      completed_at = null
  where id = v_run.id;

  return jsonb_build_object(
    'replayed', false,
    'runId', v_run.id,
    'projectId', v_run.project_id,
    'status', 'running',
    'reanalysisMode', v_run.reanalysis_mode,
    'attemptNumber', v_next_attempt,
    'claimToken', v_claim_token,
    'leaseExpiresAt', v_lease_expires_at,
    'projectName', v_project.name,
    'projectSummary', coalesce(v_run.project_summary_used, v_project.summary),
    'sources', v_sources_out
  );
end;
$$;

-- 2. Renew an active analysis run lease (claim-token & attempt fenced)
create or replace function public.renew_analysis_run_lease(
  p_run_id uuid,
  p_claim_token uuid,
  p_attempt_number integer,
  p_extend_seconds integer default 120
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := timezone('utc', pg_catalog.now());
  v_extend_secs integer;
  v_new_lease timestamptz;
  v_run public.analysis_runs%rowtype;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  v_extend_secs := pg_catalog.least(pg_catalog.greatest(coalesce(p_extend_seconds, 120), 30), 1800);

  select ar.*
  into v_run
  from public.analysis_runs ar
  where ar.id = p_run_id
    and ar.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Analysis run was not found.' using errcode = 'P0002';
  end if;

  if v_run.status <> 'running'
     or v_run.claim_token is distinct from p_claim_token
     or v_run.attempt_number <> p_attempt_number then
    raise exception '[CONFLICT] Cannot renew lease: claim token or attempt number is stale.';
  end if;

  v_new_lease := pg_catalog.greatest(coalesce(v_run.lease_expires_at, v_now), v_now)
                 + pg_catalog.make_interval(secs => v_extend_secs);

  update public.analysis_runs
  set lease_expires_at = v_new_lease
  where id = p_run_id;

  return v_new_lease;
end;
$$;

-- 3. Supersede eligible unapproved requirements (pending | needs_revision only; approved & rejected untouched)
create or replace function public.supersede_pending_requirements(
  p_project_id uuid,
  p_superseded_by_run_id uuid
)
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := timezone('utc', pg_catalog.now());
  v_run_project_id uuid;
  v_superseded_ids uuid[];
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  select ar.project_id
  into v_run_project_id
  from public.analysis_runs ar
  where ar.id = p_superseded_by_run_id
    and ar.project_id = p_project_id
    and ar.owner_id = v_user_id;

  if v_run_project_id is null then
    raise exception '[NOT_FOUND] Analysis run was not found for project.' using errcode = 'P0002';
  end if;

  perform pg_catalog.set_config('briefready.allow_system_supersede', 'true', true);

  with updated as (
    update public.requirements r
    set approval_status = 'superseded',
        superseded_by_run_id = p_superseded_by_run_id,
        superseded_at = v_now
    where r.project_id = p_project_id
      and r.owner_id = v_user_id
      and r.approval_status in ('pending', 'needs_revision')
      and r.analysis_run_id is distinct from p_superseded_by_run_id
    returning r.id
  )
  select coalesce(array_agg(id), '{}'::uuid[])
  into v_superseded_ids
  from updated;

  return v_superseded_ids;
end;
$$;

-- 4. Atomic Phase 3A analysis persistence (claim-fenced; inserts reqs, evidence, missing_info, join rows, questions)
create or replace function public.complete_analysis_run_persistence(
  p_run_id uuid,
  p_claim_token uuid,
  p_attempt_number integer,
  p_analysis_summary text,
  p_requirements jsonb,
  p_missing_decisions jsonb default '[]'::jsonb,
  p_clarification_questions jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := timezone('utc', pg_catalog.now());
  v_run public.analysis_runs%rowtype;
  v_project public.projects%rowtype;
  v_superseded_ids uuid[] := '{}'::uuid[];
  v_next_code_num integer;
  v_req_elem jsonb;
  v_ev_elem jsonb;
  v_gap_elem jsonb;
  v_clar_elem jsonb;
  v_req_id uuid;
  v_gap_id uuid;
  v_clar_id uuid;
  v_code text;
  v_req_map jsonb := '{}'::jsonb;
  v_gap_map jsonb := '{}'::jsonb;
  v_created_req_ids uuid[] := '{}'::uuid[];
  v_created_gap_ids uuid[] := '{}'::uuid[];
  v_created_clar_ids uuid[] := '{}'::uuid[];
  v_related_ids uuid[];
  v_rel_key text;
  v_rel_id uuid;
  v_target_gap_id uuid;
  v_target_req_id uuid;
  v_confirmed_count integer := 0;
  v_unclear_count integer := 0;
  v_duplicate_candidate_count integer := 0;
  v_conflict_id uuid;
  v_conflict_kind text;
  v_run_summary jsonb;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  if jsonb_typeof(p_requirements) <> 'array' then
    raise exception '[VALIDATION_ERROR] p_requirements must be a JSON array.';
  end if;

  select ar.*
  into v_run
  from public.analysis_runs ar
  where ar.id = p_run_id
    and ar.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Analysis run was not found.' using errcode = 'P0002';
  end if;

  if v_run.status <> 'running'
     or v_run.claim_token is distinct from p_claim_token
     or v_run.attempt_number <> p_attempt_number then
    raise exception '[CONFLICT] Stale or invalid claim token/attempt for analysis run %.', p_run_id;
  end if;

  select p.*
  into v_project
  from public.projects p
  where p.id = v_run.project_id
    and p.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Project was not found.' using errcode = 'P0002';
  end if;

  if v_run.reanalysis_mode = 'supersede_pending' then
    v_superseded_ids := public.supersede_pending_requirements(v_run.project_id, p_run_id);
  end if;

  select coalesce(
    max(
      case
        when r.code ~ '^REQ-[0-9]+$'
          then (substring(r.code from '^REQ-([0-9]+)$'))::integer
        else 0
      end
    ),
    0
  ) + 1
  into v_next_code_num
  from public.requirements r
  where r.project_id = v_run.project_id;

  -- Insert requirements and provenance-attributed evidence
  for v_req_elem in select value from jsonb_array_elements(p_requirements)
  loop
    v_code := case
      when v_next_code_num < 1000
        then 'REQ-' || pg_catalog.lpad(v_next_code_num::text, 3, '0')
      else 'REQ-' || v_next_code_num::text
    end;
    v_next_code_num := v_next_code_num + 1;

    if (v_req_elem->>'classification') = 'confirmed' then
      v_confirmed_count := v_confirmed_count + 1;
    else
      v_unclear_count := v_unclear_count + 1;
    end if;

    v_conflict_id := nullif(pg_catalog.btrim(coalesce(v_req_elem->>'conflictsWithRequirementId', '')), '')::uuid;
    v_conflict_kind := nullif(pg_catalog.btrim(coalesce(v_req_elem->>'conflictKind', '')), '');
    if v_conflict_id is not null then
      v_duplicate_candidate_count := v_duplicate_candidate_count + 1;
    end if;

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
      priority_band,
      importance_rationale,
      factor_rationales,
      analysis_run_id,
      ambiguity_notes,
      conflicts_with_requirement_id,
      conflict_kind,
      conflict_note
    )
    values (
      v_run.project_id,
      v_user_id,
      v_code,
      v_req_elem->>'title',
      v_req_elem->>'description',
      v_req_elem->>'category',
      v_req_elem->>'classification',
      'pending',
      ((v_req_elem->'importanceFactors'->>'scopeImpact'))::numeric,
      ((v_req_elem->'importanceFactors'->>'timeCostImpact'))::numeric,
      ((v_req_elem->'importanceFactors'->>'dependencyImpact'))::numeric,
      ((v_req_elem->'importanceFactors'->>'urgency'))::numeric,
      (v_req_elem->>'weightedScore')::numeric,
      v_req_elem->>'priorityBand',
      v_req_elem->>'importanceRationale',
      v_req_elem->'factorRationales',
      p_run_id,
      v_req_elem->>'ambiguityNotes',
      v_conflict_id,
      v_conflict_kind,
      nullif(pg_catalog.btrim(coalesce(v_req_elem->>'conflictNote', '')), '')
    )
    returning id into v_req_id;

    v_created_req_ids := array_append(v_created_req_ids, v_req_id);
    if nullif(pg_catalog.btrim(coalesce(v_req_elem->>'tempKey', '')), '') is not null then
      v_req_map := jsonb_set(v_req_map, array[pg_catalog.btrim(v_req_elem->>'tempKey')], to_jsonb(v_req_id::text), true);
    end if;

    if jsonb_typeof(v_req_elem->'evidence') <> 'array' or jsonb_array_length(v_req_elem->'evidence') = 0 then
      raise exception '[VALIDATION_ERROR] Requirement % must cite at least one source evidence item.', v_code;
    end if;

    for v_ev_elem in select value from jsonb_array_elements(v_req_elem->'evidence')
    loop
      insert into public.requirement_evidence (
        requirement_id,
        project_id,
        owner_id,
        source_type,
        source_label,
        excerpt,
        location_hint,
        confidence_note,
        analysis_run_id,
        analysis_run_source_id,
        source_temp_key,
        project_source_id,
        clarification_response_id,
        start_offset,
        end_offset
      )
      values (
        v_req_id,
        v_run.project_id,
        v_user_id,
        v_ev_elem->>'sourceType',
        v_ev_elem->>'sourceLabel',
        v_ev_elem->>'excerpt',
        v_ev_elem->>'locationHint',
        v_ev_elem->>'confidenceNote',
        p_run_id,
        (v_ev_elem->>'analysisRunSourceId')::uuid,
        v_ev_elem->>'sourceTempKey',
        nullif(pg_catalog.btrim(coalesce(v_ev_elem->>'projectSourceId', '')), '')::uuid,
        null,
        nullif(pg_catalog.btrim(coalesce(v_ev_elem->>'startOffset', '')), '')::integer,
        nullif(pg_catalog.btrim(coalesce(v_ev_elem->>'endOffset', '')), '')::integer
      );
    end loop;
  end loop;

  -- Insert missing_information + normalized missing_information_requirements join rows
  if jsonb_typeof(p_missing_decisions) = 'array' then
    for v_gap_elem in select value from jsonb_array_elements(p_missing_decisions)
    loop
      v_related_ids := '{}'::uuid[];
      if jsonb_typeof(v_gap_elem->'relatedRequirementTempKeys') = 'array' then
        for v_rel_key in select value from jsonb_array_elements_text(v_gap_elem->'relatedRequirementTempKeys')
        loop
          v_rel_id := (v_req_map->>pg_catalog.btrim(v_rel_key))::uuid;
          if v_rel_id is not null and not (v_rel_id = any(v_related_ids)) then
            v_related_ids := array_append(v_related_ids, v_rel_id);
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
        related_requirement_ids,
        analysis_run_id,
        suggested_question
      )
      values (
        v_run.project_id,
        v_user_id,
        v_gap_elem->>'title',
        v_gap_elem->>'description',
        v_gap_elem->>'impactSummary',
        v_gap_elem->>'severity',
        'open',
        v_related_ids,
        p_run_id,
        v_gap_elem->>'suggestedQuestion'
      )
      returning id into v_gap_id;

      v_created_gap_ids := array_append(v_created_gap_ids, v_gap_id);
      if nullif(pg_catalog.btrim(coalesce(v_gap_elem->>'tempKey', '')), '') is not null then
        v_gap_map := jsonb_set(v_gap_map, array[pg_catalog.btrim(v_gap_elem->>'tempKey')], to_jsonb(v_gap_id::text), true);
      end if;

      insert into public.missing_information_requirements (
        missing_info_id,
        requirement_id,
        project_id,
        owner_id
      )
      select
        v_gap_id,
        rid,
        v_run.project_id,
        v_user_id
      from unnest(v_related_ids) as rid
      on conflict (missing_info_id, requirement_id) do nothing;
    end loop;
  end if;

  -- Insert clarification_questions starting in 'draft' (contextual associations only)
  if jsonb_typeof(p_clarification_questions) = 'array' then
    for v_clar_elem in select value from jsonb_array_elements(p_clarification_questions)
    loop
      v_target_gap_id := null;
      if nullif(pg_catalog.btrim(coalesce(v_clar_elem->>'targetMissingDecisionTempKey', '')), '') is not null then
        v_target_gap_id := (v_gap_map->>pg_catalog.btrim(v_clar_elem->>'targetMissingDecisionTempKey'))::uuid;
      end if;

      v_target_req_id := null;
      if nullif(pg_catalog.btrim(coalesce(v_clar_elem->>'targetRequirementTempKey', '')), '') is not null then
        v_target_req_id := (v_req_map->>pg_catalog.btrim(v_clar_elem->>'targetRequirementTempKey'))::uuid;
      end if;

      insert into public.clarification_questions (
        project_id,
        owner_id,
        missing_info_id,
        requirement_id,
        associated_requirement_ids,
        analysis_run_id,
        question,
        context,
        recipient_role,
        status
      )
      values (
        v_run.project_id,
        v_user_id,
        v_target_gap_id,
        v_target_req_id,
        case when v_target_req_id is not null then array[v_target_req_id] else '{}'::uuid[] end,
        p_run_id,
        v_clar_elem->>'question',
        coalesce(v_clar_elem->>'context', ''),
        v_clar_elem->>'recipientRole',
        'draft'
      )
      returning id into v_clar_id;

      v_created_clar_ids := array_append(v_created_clar_ids, v_clar_id);
    end loop;
  end if;

  -- Concurrent workflow lifecycle rule: never auto-set awaiting_clarification
  if v_project.status in ('draft', 'analyzing', 'ready') then
    update public.projects
    set status = 'in_review'
    where id = v_run.project_id;
  end if;

  v_run_summary := jsonb_build_object(
    'runId', p_run_id,
    'projectId', v_run.project_id,
    'reanalysisMode', v_run.reanalysis_mode,
    'status', 'completed',
    'confirmedCount', v_confirmed_count,
    'unclearCount', v_unclear_count,
    'missingInfoCount', coalesce(array_length(v_created_gap_ids, 1), 0),
    'clarificationQuestionCount', coalesce(array_length(v_created_clar_ids, 1), 0),
    'supersededCount', coalesce(array_length(v_superseded_ids, 1), 0),
    'duplicateCandidateCount', v_duplicate_candidate_count
  );

  update public.analysis_runs
  set status = 'completed',
      claim_token = null,
      lease_expires_at = null,
      analysis_summary = pg_catalog.btrim(p_analysis_summary),
      result_summary = v_run_summary,
      completed_at = v_now
  where id = p_run_id;

  return jsonb_build_object(
    'analysisRun', jsonb_build_object(
      'id', p_run_id,
      'projectId', v_run.project_id,
      'status', 'completed',
      'attemptNumber', v_run.attempt_number,
      'reanalysisMode', v_run.reanalysis_mode,
      'analysisSummary', pg_catalog.btrim(p_analysis_summary),
      'resultSummary', v_run_summary,
      'completedAt', v_now
    ),
    'persisted', jsonb_build_object(
      'requirementIds', v_created_req_ids,
      'missingInfoIds', v_created_gap_ids,
      'clarificationQuestionIds', v_created_clar_ids,
      'supersededRequirementIds', v_superseded_ids
    ),
    'tempKeyMap', jsonb_build_object(
      'requirements', v_req_map,
      'missingDecisions', v_gap_map
    )
  );
end;
$$;

-- 5. Fenced Phase 3B failure transition (only mutates if claim_token & attempt_number match)
create or replace function public.fail_analysis_run(
  p_run_id uuid,
  p_claim_token uuid,
  p_attempt_number integer,
  p_error_code text,
  p_error_message text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := timezone('utc', pg_catalog.now());
  v_run public.analysis_runs%rowtype;
  v_has_completed boolean;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  select ar.*
  into v_run
  from public.analysis_runs ar
  where ar.id = p_run_id
    and ar.owner_id = v_user_id
  for update;

  if not found then
    return false;
  end if;

  if v_run.status <> 'running'
     or v_run.claim_token is distinct from p_claim_token
     or v_run.attempt_number <> p_attempt_number then
    return false;
  end if;

  update public.analysis_runs
  set status = 'failed',
      claim_token = null,
      lease_expires_at = null,
      error_code = nullif(pg_catalog.btrim(coalesce(p_error_code, '')), ''),
      error_message = pg_catalog.left(pg_catalog.btrim(coalesce(p_error_message, '')), 300),
      completed_at = v_now
  where id = p_run_id;

  select exists(
    select 1
    from public.analysis_runs ar2
    where ar2.project_id = v_run.project_id
      and ar2.status = 'completed'
  )
  into v_has_completed;

  if not v_has_completed then
    update public.projects
    set status = 'draft'
    where id = v_run.project_id
      and status = 'analyzing';
  end if;

  return true;
end;
$$;

-- 6. Developer approval / rejection / needs_revision decision RPC (blocks superseded)
create or replace function public.review_requirement_approval(
  p_requirement_id uuid,
  p_approval_status text,
  p_reviewer_notes text default null
)
returns public.requirements
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := timezone('utc', pg_catalog.now());
  v_req public.requirements%rowtype;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  if p_approval_status not in ('approved', 'rejected', 'needs_revision') then
    raise exception '[VALIDATION_ERROR] approvalStatus must be approved, rejected, or needs_revision.';
  end if;

  select r.*
  into v_req
  from public.requirements r
  where r.id = p_requirement_id
    and r.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Requirement was not found.' using errcode = 'P0002';
  end if;

  if v_req.approval_status = 'superseded' then
    raise exception '[CONFLICT] Superseded requirements cannot receive approval decisions.';
  end if;

  update public.requirements
  set approval_status = p_approval_status,
      reviewer_notes = nullif(pg_catalog.btrim(coalesce(p_reviewer_notes, '')), ''),
      approved_by = case when p_approval_status = 'approved' then v_user_id else null end,
      approved_at = case when p_approval_status = 'approved' then v_now else null end
  where id = p_requirement_id
  returning * into v_req;

  return v_req;
end;
$$;

-- 7. Atomic clarification response review and explicit-target evidence attachment
create or replace function public.review_clarification_response_atomic(
  p_response_id uuid,
  p_review_status text,
  p_review_notes text default null,
  p_evidence_target_requirement_ids uuid[] default '{}'::uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_now timestamptz := timezone('utc', pg_catalog.now());
  v_response public.clarification_responses%rowtype;
  v_question public.clarification_questions%rowtype;
  v_unique_targets uuid[] := '{}'::uuid[];
  v_target_id uuid;
  v_target_req public.requirements%rowtype;
  v_evidence_id uuid;
  v_attached_evidence_ids uuid[] := '{}'::uuid[];
  v_source_label text;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  if p_review_status not in ('approved', 'rejected', 'needs_followup') then
    raise exception '[VALIDATION_ERROR] Invalid clarification reviewStatus: %.', p_review_status;
  end if;

  if p_review_status <> 'approved' and coalesce(array_length(p_evidence_target_requirement_ids, 1), 0) > 0 then
    raise exception '[VALIDATION_ERROR] Evidence target requirements may only be selected when reviewStatus is approved.';
  end if;

  select cr.*
  into v_response
  from public.clarification_responses cr
  where cr.id = p_response_id
    and cr.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Clarification response was not found.' using errcode = 'P0002';
  end if;

  select cq.*
  into v_question
  from public.clarification_questions cq
  where cq.id = v_response.question_id
    and cq.project_id = v_response.project_id
    and cq.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Parent clarification question was not found.' using errcode = 'P0002';
  end if;

  if p_review_status = 'approved' and coalesce(array_length(p_evidence_target_requirement_ids, 1), 0) > 0 then
    foreach v_target_id in array p_evidence_target_requirement_ids
    loop
      if not (v_target_id = any(v_unique_targets)) then
        v_unique_targets := array_append(v_unique_targets, v_target_id);
      end if;
    end loop;
  end if;

  update public.clarification_responses
  set review_status = p_review_status,
      reviewed_by = v_user_id,
      reviewed_at = v_now,
      review_notes = nullif(pg_catalog.btrim(coalesce(p_review_notes, '')), ''),
      evidence_target_requirement_ids = v_unique_targets
  where id = p_response_id
  returning * into v_response;

  update public.clarification_questions
  set status = case
    when p_review_status = 'approved' then 'accepted'
    when p_review_status = 'rejected' then 'rejected'
    else 'sent'
  end
  where id = v_question.id;

  if p_review_status = 'approved' then
    if v_question.missing_info_id is not null then
      update public.missing_information
      set status = 'resolved',
          resolution_note = coalesce(
            nullif(pg_catalog.btrim(coalesce(p_review_notes, '')), ''),
            pg_catalog.left(pg_catalog.btrim(v_response.response_text), 500)
          ),
          resolved_at = v_now
      where id = v_question.missing_info_id
        and project_id = v_response.project_id
        and owner_id = v_user_id;
    end if;

    v_source_label := case
      when nullif(pg_catalog.btrim(coalesce(v_response.responder_name, '')), '') is not null
        then pg_catalog.left('Clarification from ' || pg_catalog.btrim(v_response.responder_name), 160)
      else 'Developer-Approved Clarification Response'
    end;

    -- Attach ONLY to explicitly selected target requirements; never alter requirement.approval_status
    foreach v_target_id in array v_unique_targets
    loop
      select r.*
      into v_target_req
      from public.requirements r
      where r.id = v_target_id
        and r.project_id = v_response.project_id
        and r.owner_id = v_user_id
      for update;

      if not found then
        raise exception '[NOT_FOUND] Target requirement % was not found in project.', v_target_id using errcode = 'P0002';
      end if;

      if v_target_req.approval_status = 'superseded' then
        raise exception '[CONFLICT] Cannot attach clarification evidence to superseded requirement %.', v_target_id;
      end if;

      insert into public.requirement_evidence (
        requirement_id,
        project_id,
        owner_id,
        source_type,
        source_label,
        excerpt,
        location_hint,
        confidence_note,
        clarification_response_id
      )
      values (
        v_target_id,
        v_response.project_id,
        v_user_id,
        'clarification',
        v_source_label,
        pg_catalog.left(pg_catalog.btrim(v_response.response_text), 2000),
        null,
        coalesce(
          nullif(pg_catalog.btrim(coalesce(p_review_notes, '')), ''),
          'Developer-approved stakeholder clarification response'
        ),
        p_response_id
      )
      on conflict (clarification_response_id, requirement_id)
      where clarification_response_id is not null
      do nothing
      returning id into v_evidence_id;

      if v_evidence_id is not null then
        v_attached_evidence_ids := array_append(v_attached_evidence_ids, v_evidence_id);
      end if;
    end loop;
  end if;

  return jsonb_build_object(
    'responseId', v_response.id,
    'questionId', v_response.question_id,
    'reviewStatus', v_response.review_status,
    'reviewedBy', v_response.reviewed_by,
    'reviewedAt', v_response.reviewed_at,
    'evidenceTargetRequirementIds', v_response.evidence_target_requirement_ids,
    'attachedEvidenceIds', v_attached_evidence_ids
  );
end;
$$;

-- 8. Atomic readiness snapshot persistence & project readiness_score sync
create or replace function public.record_readiness_assessment(
  p_project_id uuid,
  p_score numeric,
  p_status text,
  p_is_brief_ready boolean,
  p_metrics jsonb,
  p_reasons jsonb,
  p_assessed_at timestamptz default timezone('utc', pg_catalog.now())
)
returns public.readiness_assessments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_project public.projects%rowtype;
  v_assessment public.readiness_assessments%rowtype;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  if p_score < 0 or p_score > 100 then
    raise exception '[VALIDATION_ERROR] Readiness score must be between 0 and 100.';
  end if;

  if p_status not in ('not_ready', 'needs_clarification', 'partially_ready', 'ready') then
    raise exception '[VALIDATION_ERROR] Invalid readiness status: %.', p_status;
  end if;

  select p.*
  into v_project
  from public.projects p
  where p.id = p_project_id
    and p.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Project was not found.' using errcode = 'P0002';
  end if;

  insert into public.readiness_assessments (
    project_id,
    owner_id,
    score,
    status,
    is_brief_ready,
    metrics,
    reasons,
    assessed_at
  )
  values (
    p_project_id,
    v_user_id,
    p_score,
    p_status,
    p_is_brief_ready,
    coalesce(p_metrics, '{}'::jsonb),
    coalesce(p_reasons, '[]'::jsonb),
    coalesce(p_assessed_at, timezone('utc', pg_catalog.now()))
  )
  returning * into v_assessment;

  update public.projects
  set readiness_score = p_score
  where id = p_project_id;

  return v_assessment;
end;
$$;

-- 9. Versioned requirement brief creation & atomic section update RPCs
create or replace function public.create_requirement_brief_version(
  p_project_id uuid,
  p_title text,
  p_summary text,
  p_sections jsonb,
  p_approved_requirement_ids uuid[],
  p_unresolved_missing_info_ids uuid[] default '{}'::uuid[],
  p_status text default 'draft'
)
returns public.requirement_briefs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_project public.projects%rowtype;
  v_next_version integer;
  v_req_id uuid;
  v_approved_count integer;
  v_unique_approved uuid[] := '{}'::uuid[];
  v_brief public.requirement_briefs%rowtype;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  if p_status not in ('draft', 'ready_for_review', 'finalized') then
    raise exception '[VALIDATION_ERROR] Invalid brief status: %.', p_status;
  end if;

  select p.*
  into v_project
  from public.projects p
  where p.id = p_project_id
    and p.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Project was not found.' using errcode = 'P0002';
  end if;

  if coalesce(array_length(p_approved_requirement_ids, 1), 0) > 0 then
    foreach v_req_id in array p_approved_requirement_ids
    loop
      if not (v_req_id = any(v_unique_approved)) then
        v_unique_approved := array_append(v_unique_approved, v_req_id);
      end if;
    end loop;

    select count(*)
    into v_approved_count
    from public.requirements r
    where r.project_id = p_project_id
      and r.owner_id = v_user_id
      and r.approval_status = 'approved'
      and r.id = any(v_unique_approved);

    if v_approved_count <> array_length(v_unique_approved, 1) then
      raise exception '[UNPROCESSABLE_ENTITY] Brief approved_requirement_ids must reference developer-approved requirements in the same project.';
    end if;
  end if;

  select coalesce(max(rb.version), 0) + 1
  into v_next_version
  from public.requirement_briefs rb
  where rb.project_id = p_project_id;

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
    v_user_id,
    v_next_version,
    p_status,
    pg_catalog.btrim(p_title),
    coalesce(p_summary, ''),
    coalesce(p_sections, '[]'::jsonb),
    v_unique_approved,
    coalesce(p_unresolved_missing_info_ids, '{}'::uuid[])
  )
  returning * into v_brief;

  return v_brief;
end;
$$;

create or replace function public.update_requirement_brief_section(
  p_brief_id uuid,
  p_section_id text,
  p_title text default null,
  p_content text default null,
  p_status text default null
)
returns public.requirement_briefs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_brief public.requirement_briefs%rowtype;
  v_updated_sections jsonb;
  v_found_section boolean := false;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  if p_status is not null and p_status not in ('draft', 'ready_for_review', 'finalized') then
    raise exception '[VALIDATION_ERROR] Invalid brief status: %.', p_status;
  end if;

  select rb.*
  into v_brief
  from public.requirement_briefs rb
  where rb.id = p_brief_id
    and rb.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Requirement brief was not found.' using errcode = 'P0002';
  end if;

  select exists(
    select 1
    from jsonb_array_elements(v_brief.sections) s
    where s->>'id' = p_section_id
  )
  into v_found_section;

  if not v_found_section then
    raise exception '[NOT_FOUND] Brief section % was not found.', p_section_id using errcode = 'P0002';
  end if;

  select coalesce(
    jsonb_agg(
      case
        when s->>'id' = p_section_id then
          s
          || case when p_title is not null then jsonb_build_object('title', pg_catalog.btrim(p_title)) else '{}'::jsonb end
          || case when p_content is not null then jsonb_build_object('content', p_content) else '{}'::jsonb end
        else s
      end
      order by idx
    ),
    '[]'::jsonb
  )
  into v_updated_sections
  from jsonb_array_elements(v_brief.sections) with ordinality as elem(s, idx);

  update public.requirement_briefs
  set sections = v_updated_sections,
      status = coalesce(p_status, status)
  where id = p_brief_id
  returning * into v_brief;

  return v_brief;
end;
$$;

-- Restrict RPC execution strictly to authenticated role (never anon or public)
revoke all on function public.claim_analysis_run(uuid, text, text, text, text, jsonb, jsonb, integer) from public;
grant execute on function public.claim_analysis_run(uuid, text, text, text, text, jsonb, jsonb, integer) to authenticated;

revoke all on function public.renew_analysis_run_lease(uuid, uuid, integer, integer) from public;
grant execute on function public.renew_analysis_run_lease(uuid, uuid, integer, integer) to authenticated;

revoke all on function public.supersede_pending_requirements(uuid, uuid) from public;
grant execute on function public.supersede_pending_requirements(uuid, uuid) to authenticated;

revoke all on function public.complete_analysis_run_persistence(uuid, uuid, integer, text, jsonb, jsonb, jsonb) from public;
grant execute on function public.complete_analysis_run_persistence(uuid, uuid, integer, text, jsonb, jsonb, jsonb) to authenticated;

revoke all on function public.fail_analysis_run(uuid, uuid, integer, text, text) from public;
grant execute on function public.fail_analysis_run(uuid, uuid, integer, text, text) to authenticated;

revoke all on function public.review_requirement_approval(uuid, text, text) from public;
grant execute on function public.review_requirement_approval(uuid, text, text) to authenticated;

revoke all on function public.review_clarification_response_atomic(uuid, text, text, uuid[]) from public;
grant execute on function public.review_clarification_response_atomic(uuid, text, text, uuid[]) to authenticated;

revoke all on function public.record_readiness_assessment(uuid, numeric, text, boolean, jsonb, jsonb, timestamptz) from public;
grant execute on function public.record_readiness_assessment(uuid, numeric, text, boolean, jsonb, jsonb, timestamptz) to authenticated;

revoke all on function public.create_requirement_brief_version(uuid, text, text, jsonb, uuid[], uuid[], text) from public;
grant execute on function public.create_requirement_brief_version(uuid, text, text, jsonb, uuid[], uuid[], text) to authenticated;

revoke all on function public.update_requirement_brief_section(uuid, text, text, text, text) from public;
grant execute on function public.update_requirement_brief_section(uuid, text, text, text, text) to authenticated;
