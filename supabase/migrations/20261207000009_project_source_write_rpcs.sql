-- BriefReady Migration 000009: Secure Standalone Project Source Write RPCs
-- Preserves SELECT-only direct table privileges on public.project_sources while
-- enabling authenticated create_project_source() and update_project_source() under
-- canonical project row locks, 10-source / 180,000-char limits, outer-trimmed dedup
-- parity with claim_analysis_run(), and provenance immutability guarantees.

-- ============================================================================
-- 1. create_project_source(p_project_id, p_source_type, p_source_label, p_raw_text)
-- ============================================================================

create or replace function public.create_project_source(
  p_project_id uuid,
  p_source_type text,
  p_source_label text,
  p_raw_text text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- Canonical outer whitespace set matching ECMAScript String.prototype.trim()
  -- (space, tab, LF, CR, FF, VT, NBSP, Ogham, U+2000..U+200A, LS, PS, NNBSP, MMSP, Ideographic, BOM).
  c_trim_chars constant text := E' \t\n\r\f\u000b\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';
  v_user_id uuid := auth.uid();
  v_project public.projects%rowtype;
  v_source_type text;
  v_source_label text;
  v_raw_text text;
  v_char_count integer;
  v_content_hash text;
  v_existing public.project_sources%rowtype;
  v_created public.project_sources%rowtype;
  v_existing_count integer := 0;
  v_existing_chars bigint := 0;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  if p_project_id is null then
    raise exception '[VALIDATION_ERROR] projectId is required.';
  end if;

  v_source_type := pg_catalog.btrim(coalesce(p_source_type, ''), c_trim_chars);
  if v_source_type not in ('transcript', 'document', 'email', 'note') then
    raise exception '[VALIDATION_ERROR] Source type must be one of transcript, document, email, or note.';
  end if;

  v_source_label := pg_catalog.btrim(coalesce(p_source_label, ''), c_trim_chars);
  if pg_catalog.char_length(v_source_label) not between 1 and 140 then
    raise exception '[VALIDATION_ERROR] Source label must be between 1 and 140 characters.';
  end if;

  -- Canonical outer whitespace trimming removes leading/trailing whitespace matching
  -- JS String.prototype.trim() while preserving all internal spaces, tabs, and line breaks.
  v_raw_text := pg_catalog.btrim(coalesce(p_raw_text, ''), c_trim_chars);
  v_char_count := pg_catalog.char_length(v_raw_text);
  if v_char_count < 20 or v_char_count > 50000 then
    raise exception '[VALIDATION_ERROR] Source text must be between 20 and 50000 characters.';
  end if;

  v_content_hash := pg_catalog.md5(v_raw_text);

  -- Canonical lock order: parent projects row FOR UPDATE strictly first.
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
    raise exception '[CONFLICT] Archived projects cannot add new client instruction sources.';
  end if;

  -- Check exact deduplication tuple first under project lock so retries on
  -- an already-full project replay cleanly instead of failing capacity checks.
  select ps.*
  into v_existing
  from public.project_sources ps
  where ps.project_id = p_project_id
    and ps.owner_id = v_user_id
    and ps.source_type = v_source_type
    and ps.source_label = v_source_label
    and ps.content_hash = v_content_hash;

  if found then
    return pg_catalog.jsonb_build_object(
      'replayed', true,
      'source', pg_catalog.jsonb_build_object(
        'id', v_existing.id,
        'projectId', v_existing.project_id,
        'sourceType', v_existing.source_type,
        'sourceLabel', v_existing.source_label,
        'contentHash', v_existing.content_hash,
        'rawText', v_existing.raw_text,
        'charCount', v_existing.char_count,
        'createdAt', v_existing.created_at,
        'updatedAt', v_existing.updated_at
      )
    );
  end if;

  -- Enforce project-wide source caps atomically under parent FOR UPDATE lock.
  select
    pg_catalog.count(*)::integer,
    coalesce(pg_catalog.sum(ps.char_count), 0)::bigint
  into v_existing_count, v_existing_chars
  from public.project_sources ps
  where ps.project_id = p_project_id
    and ps.owner_id = v_user_id;

  if v_existing_count >= 10 then
    raise exception '[UNPROCESSABLE_ENTITY] Projects may contain at most 10 sources.';
  end if;

  if v_existing_chars + v_char_count > 180000 then
    raise exception '[UNPROCESSABLE_ENTITY] Aggregate source character count exceeds the 180000 character limit.';
  end if;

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
    v_source_type,
    v_source_label,
    v_content_hash,
    v_raw_text,
    v_char_count
  )
  returning * into v_created;

  return pg_catalog.jsonb_build_object(
    'replayed', false,
    'source', pg_catalog.jsonb_build_object(
      'id', v_created.id,
      'projectId', v_created.project_id,
      'sourceType', v_created.source_type,
      'sourceLabel', v_created.source_label,
      'contentHash', v_created.content_hash,
      'rawText', v_created.raw_text,
      'charCount', v_created.char_count,
      'createdAt', v_created.created_at,
      'updatedAt', v_created.updated_at
    )
  );
end;
$$;

-- ============================================================================
-- 2. update_project_source(p_source_id, p_source_type, p_source_label, p_raw_text)
-- ============================================================================

create or replace function public.update_project_source(
  p_source_id uuid,
  p_source_type text default null,
  p_source_label text default null,
  p_raw_text text default null
)
returns public.project_sources
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- Canonical outer whitespace set matching ECMAScript String.prototype.trim().
  c_trim_chars constant text := E' \t\n\r\f\u000b\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';
  v_user_id uuid := auth.uid();
  v_project_id uuid;
  v_project public.projects%rowtype;
  v_source public.project_sources%rowtype;
  v_next_type text;
  v_next_label text;
  v_next_text text;
  v_next_char_count integer;
  v_next_hash text;
  v_other_chars bigint := 0;
  v_updated public.project_sources%rowtype;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  if p_source_id is null then
    raise exception '[VALIDATION_ERROR] sourceId is required.';
  end if;

  if p_source_type is null and p_source_label is null and p_raw_text is null then
    raise exception '[VALIDATION_ERROR] Provide at least one source field to update.';
  end if;

  -- Resolve parent project_id unlocked first so we always acquire projects
  -- FOR UPDATE strictly prior to project_sources FOR UPDATE.
  select ps.project_id
  into v_project_id
  from public.project_sources ps
  where ps.id = p_source_id
    and ps.owner_id = v_user_id;

  if not found then
    raise exception '[NOT_FOUND] Project source was not found.' using errcode = 'P0002';
  end if;

  select p.*
  into v_project
  from public.projects p
  where p.id = v_project_id
    and p.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Project was not found.' using errcode = 'P0002';
  end if;

  select ps.*
  into v_source
  from public.project_sources ps
  where ps.id = p_source_id
    and ps.project_id = v_project_id
    and ps.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Project source was not found.' using errcode = 'P0002';
  end if;

  if v_project.status = 'archived' then
    raise exception '[CONFLICT] Archived projects cannot modify client instruction sources.';
  end if;

  -- Preserve historical provenance: analyzed or evidence-cited sources are immutable.
  if exists (
    select 1
    from public.analysis_run_sources ars
    where ars.project_source_id = v_source.id
  ) or exists (
    select 1
    from public.requirement_evidence re
    where re.project_source_id = v_source.id
  ) then
    raise exception '[CONFLICT] Sources already referenced by analysis runs or requirement evidence cannot be modified.';
  end if;

  v_next_type := case
    when p_source_type is not null then pg_catalog.btrim(p_source_type, c_trim_chars)
    else v_source.source_type
  end;
  if v_next_type not in ('transcript', 'document', 'email', 'note') then
    raise exception '[VALIDATION_ERROR] Source type must be one of transcript, document, email, or note.';
  end if;

  v_next_label := case
    when p_source_label is not null then pg_catalog.btrim(p_source_label, c_trim_chars)
    else v_source.source_label
  end;
  if pg_catalog.char_length(v_next_label) not between 1 and 140 then
    raise exception '[VALIDATION_ERROR] Source label must be between 1 and 140 characters.';
  end if;

  v_next_text := case
    when p_raw_text is not null then pg_catalog.btrim(p_raw_text, c_trim_chars)
    else v_source.raw_text
  end;
  v_next_char_count := pg_catalog.char_length(v_next_text);
  if v_next_char_count < 20 or v_next_char_count > 50000 then
    raise exception '[VALIDATION_ERROR] Source text must be between 20 and 50000 characters.';
  end if;

  v_next_hash := pg_catalog.md5(v_next_text);

  -- Enforce 180,000 aggregate character limit excluding current source row.
  select coalesce(pg_catalog.sum(ps.char_count), 0)::bigint
  into v_other_chars
  from public.project_sources ps
  where ps.project_id = v_project.id
    and ps.owner_id = v_user_id
    and ps.id <> v_source.id;

  if v_other_chars + v_next_char_count > 180000 then
    raise exception '[UNPROCESSABLE_ENTITY] Aggregate source character count exceeds the 180000 character limit.';
  end if;

  -- Prevent ambiguous collision with another source carrying identical dedup tuple.
  if exists (
    select 1
    from public.project_sources ps
    where ps.project_id = v_project.id
      and ps.owner_id = v_user_id
      and ps.source_type = v_next_type
      and ps.source_label = v_next_label
      and ps.content_hash = v_next_hash
      and ps.id <> v_source.id
  ) then
    raise exception '[CONFLICT] Another source with the same type, label, and content already exists in this project.';
  end if;

  update public.project_sources
  set source_type = v_next_type,
      source_label = v_next_label,
      content_hash = v_next_hash,
      raw_text = v_next_text,
      char_count = v_next_char_count
  where id = v_source.id
    and project_id = v_project.id
    and owner_id = v_user_id
  returning * into v_updated;

  return v_updated;
end;
$$;

-- ============================================================================
-- 3. Explicit ACL Hardening (000007-compliant)
-- ============================================================================

alter function public.create_project_source(uuid, text, text, text) owner to postgres;
alter function public.update_project_source(uuid, text, text, text) owner to postgres;

revoke all on function public.create_project_source(uuid, text, text, text) from public, anon, service_role;
grant execute on function public.create_project_source(uuid, text, text, text) to authenticated;

revoke all on function public.update_project_source(uuid, text, text, text) from public, anon, service_role;
grant execute on function public.update_project_source(uuid, text, text, text) to authenticated;
