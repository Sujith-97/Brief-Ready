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
