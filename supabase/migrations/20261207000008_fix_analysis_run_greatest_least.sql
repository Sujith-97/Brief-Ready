-- BriefReady B3.3 Phase 3.3.1 Migration 000008: Fix pg_catalog.greatest / pg_catalog.least Runtime Error
-- Replaces invalid pg_catalog.greatest(...) and pg_catalog.least(...) schema qualification
-- inside active claim_analysis_run() and renew_analysis_run_lease() definitions with standard SQL
-- greatest(...) and least(...) expressions (MinMaxExpr in PostgreSQL).
-- Preserves exact signatures, SECURITY DEFINER, SET search_path = '', existing function ACLs,
-- canonical lock ordering, ownership checks, validation bounds, and claim/attempt fencing.

-- 1. Active claim_analysis_run() (replaces line 733 from 20261207000006)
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
  v_total_char_count integer := 0;
  v_seen_temp_keys text[] := '{}'::text[];
  v_seen_type_labels text[] := '{}'::text[];
  v_type_label_key text;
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

  -- M2: Validate source bounds (1..10, 20..50000 chars/source, <=180000 aggregate, unique keys/labels) upfront
  for v_src_row in
    select value as item, (ordinality - 1)::integer as idx
    from jsonb_array_elements(p_sources) with ordinality
  loop
    v_src := v_src_row.item;
    v_src_temp_key := pg_catalog.btrim(coalesce(v_src->>'sourceTempKey', ''));
    v_src_type := coalesce(nullif(pg_catalog.btrim(v_src->>'sourceType'), ''), 'document');
    v_src_label := pg_catalog.btrim(coalesce(v_src->>'sourceLabel', ''));
    v_src_text := pg_catalog.btrim(coalesce(v_src->>'sourceText', ''));
    v_char_count := pg_catalog.char_length(v_src_text);

    if pg_catalog.char_length(v_src_temp_key) not between 1 and 60 then
      raise exception '[VALIDATION_ERROR] Source at index % must define sourceTempKey (1..60 chars).', v_src_row.idx;
    end if;

    if v_src_temp_key = any(v_seen_temp_keys) then
      raise exception '[VALIDATION_ERROR] Duplicate sourceTempKey "%" in analysis sources.', v_src_temp_key;
    end if;
    v_seen_temp_keys := array_append(v_seen_temp_keys, v_src_temp_key);

    if v_src_type not in ('transcript', 'document', 'email', 'note', 'clarification') then
      raise exception '[VALIDATION_ERROR] Invalid sourceType "%" on source "%".', v_src_type, v_src_temp_key;
    end if;

    if pg_catalog.char_length(v_src_label) not between 1 and 140 then
      raise exception '[VALIDATION_ERROR] Source "%" must define sourceLabel (1..140 chars).', v_src_temp_key;
    end if;

    v_type_label_key := v_src_type || '::' || pg_catalog.lower(v_src_label);
    if v_type_label_key = any(v_seen_type_labels) then
      raise exception '[VALIDATION_ERROR] Duplicate (sourceType, sourceLabel) "%" for source "%".', v_src_label, v_src_temp_key;
    end if;
    v_seen_type_labels := array_append(v_seen_type_labels, v_type_label_key);

    if v_char_count < 20 or v_char_count > 50000 then
      raise exception '[VALIDATION_ERROR] Source "%" sourceText must be between 20 and 50000 trimmed characters.', v_src_temp_key;
    end if;

    v_total_char_count := v_total_char_count + v_char_count;
    if v_total_char_count > 180000 then
      raise exception '[VALIDATION_ERROR] Aggregate source character count exceeds the 180000 character limit.';
    end if;
  end loop;

  v_lease_secs := least(greatest(coalesce(p_lease_seconds, 300), 30), 1800);

  -- Canonical lock order: projects FOR UPDATE -> analysis_runs FOR UPDATE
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
      v_src_temp_key := pg_catalog.btrim(v_src->>'sourceTempKey');
      v_src_type := pg_catalog.btrim(v_src->>'sourceType');
      v_src_label := pg_catalog.btrim(v_src->>'sourceLabel');
      v_src_text := pg_catalog.btrim(v_src->>'sourceText');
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
        v_src_idx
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

  -- M2: Refresh model_name and prompt_versions when reclaiming failed or expired run
  v_next_attempt := v_run.attempt_number + 1;
  v_claim_token := pg_catalog.gen_random_uuid();
  v_lease_expires_at := v_now + pg_catalog.make_interval(secs => v_lease_secs);

  update public.analysis_runs
  set status = 'running',
      attempt_number = v_next_attempt,
      claim_token = v_claim_token,
      lease_expires_at = v_lease_expires_at,
      model_name = coalesce(nullif(pg_catalog.btrim(p_model_name), ''), model_name),
      prompt_versions = case
        when p_prompt_versions is not null and p_prompt_versions <> '{}'::jsonb
          then p_prompt_versions
        else prompt_versions
      end,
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

-- 2. Active renew_analysis_run_lease() (replaces lines 331 & 350 from 20261207000005)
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

  v_extend_secs := least(greatest(coalesce(p_extend_seconds, 120), 30), 1800);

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

  v_new_lease := greatest(coalesce(v_run.lease_expires_at, v_now), v_now)
                 + pg_catalog.make_interval(secs => v_extend_secs);

  update public.analysis_runs
  set lease_expires_at = v_new_lease
  where id = p_run_id;

  return v_new_lease;
end;
$$;
