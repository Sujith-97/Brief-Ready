-- BriefReady P4.8.1 Migration 000010: Enforce Finalized Brief Immutability
-- Closes the database-level gap where direct authenticated RPC calls to
-- update_requirement_brief_section() could modify sections or revert status on a
-- finalized requirement_briefs row.
--
-- Protections:
--   1. BEFORE UPDATE trigger on public.requirement_briefs blocking any mutation
--      once old.status = 'finalized' with a [CONFLICT] exception (HTTP 409).
--   2. Hardened update_requirement_brief_section() preserving exact signature,
--      SECURITY DEFINER, SET search_path = '', and ACLs while enforcing
--      canonical parent projects -> requirement_briefs FOR UPDATE lock ordering,
--      archived-project rejection, non-empty trimmed p_title bounds, and
--      explicit finalized-brief immutability.

-- ============================================================================
-- 1. Defense-in-depth BEFORE UPDATE trigger on public.requirement_briefs
-- ============================================================================

create or replace function public.enforce_finalized_brief_immutability()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'finalized' then
    raise exception '[CONFLICT] Finalized brief versions are immutable and cannot be modified or reverted. Generate a new brief version instead.';
  end if;

  return new;
end;
$$;

alter function public.enforce_finalized_brief_immutability() owner to postgres;
revoke all on function public.enforce_finalized_brief_immutability() from public, anon, authenticated, service_role;

drop trigger if exists trg_requirement_briefs_finalized_immutable on public.requirement_briefs;
create trigger trg_requirement_briefs_finalized_immutable
  before update on public.requirement_briefs
  for each row execute function public.enforce_finalized_brief_immutability();

-- ============================================================================
-- 2. Harden update_requirement_brief_section() RPC
-- ============================================================================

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
  v_project_id uuid;
  v_project public.projects%rowtype;
  v_brief public.requirement_briefs%rowtype;
  v_updated_sections jsonb;
  v_found_section boolean := false;
begin
  if v_user_id is null then
    raise exception '[UNAUTHORIZED] Authentication required.';
  end if;

  if p_brief_id is null or nullif(pg_catalog.btrim(coalesce(p_section_id, '')), '') is null then
    raise exception '[VALIDATION_ERROR] briefId and sectionId are required.';
  end if;

  if p_status is not null and p_status not in ('draft', 'ready_for_review', 'finalized') then
    raise exception '[VALIDATION_ERROR] Invalid brief status: %.', p_status;
  end if;

  if p_title is not null and pg_catalog.char_length(pg_catalog.btrim(p_title)) not between 1 and 160 then
    raise exception '[VALIDATION_ERROR] Section title must be between 1 and 160 characters.';
  end if;

  select rb.project_id
  into v_project_id
  from public.requirement_briefs rb
  where rb.id = p_brief_id
    and rb.owner_id = v_user_id;

  if v_project_id is null then
    raise exception '[NOT_FOUND] Requirement brief was not found.' using errcode = 'P0002';
  end if;

  -- Canonical lock order: parent projects row strictly before requirement_briefs
  select p.*
  into v_project
  from public.projects p
  where p.id = v_project_id
    and p.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Requirement brief was not found.' using errcode = 'P0002';
  end if;

  if v_project.status = 'archived' then
    raise exception '[CONFLICT] Cannot edit requirement briefs for an archived project.';
  end if;

  select rb.*
  into v_brief
  from public.requirement_briefs rb
  where rb.id = p_brief_id
    and rb.project_id = v_project_id
    and rb.owner_id = v_user_id
  for update;

  if not found then
    raise exception '[NOT_FOUND] Requirement brief was not found.' using errcode = 'P0002';
  end if;

  if v_brief.status = 'finalized' then
    raise exception '[CONFLICT] Finalized brief versions are immutable and cannot be modified or reverted. Generate a new brief version instead.';
  end if;

  select exists(
    select 1
    from pg_catalog.jsonb_array_elements(v_brief.sections) s
    where s->>'id' = p_section_id
  )
  into v_found_section;

  if not v_found_section then
    raise exception '[NOT_FOUND] Brief section % was not found.', p_section_id using errcode = 'P0002';
  end if;

  select coalesce(
    pg_catalog.jsonb_agg(
      case
        when s->>'id' = p_section_id then
          s
          || case when p_title is not null then pg_catalog.jsonb_build_object('title', pg_catalog.btrim(p_title)) else '{}'::jsonb end
          || case when p_content is not null then pg_catalog.jsonb_build_object('content', p_content) else '{}'::jsonb end
        else s
      end
      order by idx
    ),
    '[]'::jsonb
  )
  into v_updated_sections
  from pg_catalog.jsonb_array_elements(v_brief.sections) with ordinality as elem(s, idx);

  update public.requirement_briefs
  set sections = v_updated_sections,
      status = coalesce(p_status, status)
  where id = p_brief_id
    and project_id = v_project_id
    and owner_id = v_user_id
  returning * into v_brief;

  return v_brief;
end;
$$;

alter function public.update_requirement_brief_section(uuid, text, text, text, text) owner to postgres;
revoke all on function public.update_requirement_brief_section(uuid, text, text, text, text) from public, anon, service_role;
grant execute on function public.update_requirement_brief_section(uuid, text, text, text, text) to authenticated;
