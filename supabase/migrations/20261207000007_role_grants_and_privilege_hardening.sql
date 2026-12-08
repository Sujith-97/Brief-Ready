-- BriefReady B3.3 Phase 3.1 / 3.1.1 Migration 000007: Role Grants & Privilege Hardening
-- Resolves missing explicit table DML grants for `authenticated` caused by PostgreSQL 17
-- default privileges, revokes unnecessary `service_role` table/RPC/schema access, locks down
-- `public` schema USAGE and trigger function EXECUTE ACLs against PUBLIC/anon, and preserves
-- all RLS policies, SECURITY DEFINER ownership checks, archive-only projects, and internal
-- supersession restrictions without modifying migrations 000001..000006.

-- ============================================================================
-- 1. Tighten `public` Schema Privileges (Authenticated USAGE Only; No CREATE)
-- ============================================================================

-- Remove PUBLIC, anon, and service_role access on schema public (pg_database_owner
-- and postgres retain ownership/maintenance). Do not touch Supabase-managed schemas.
revoke all on schema public from public, anon, service_role;
revoke create on schema public from authenticated;
grant usage on schema public to authenticated;

-- ============================================================================
-- 2. Strip PUBLIC, anon, and Unnecessary service_role Table Privileges (13 Tables)
-- ============================================================================

revoke all on
  public.projects,
  public.project_sources,
  public.analysis_runs,
  public.analysis_run_sources,
  public.requirements,
  public.requirement_evidence,
  public.missing_information,
  public.missing_information_requirements,
  public.clarification_questions,
  public.clarification_responses,
  public.requirement_briefs,
  public.checklist_tasks,
  public.readiness_assessments
from public, anon, service_role;

-- ============================================================================
-- 3. Authenticated Role Table Grants (Strict Least Privilege)
-- ============================================================================

-- Clear any inherited/default ACL bits (e.g., Dxtm) on authenticated before
-- applying the exact intended table privileges.
revoke all on
  public.projects,
  public.project_sources,
  public.analysis_runs,
  public.analysis_run_sources,
  public.requirements,
  public.requirement_evidence,
  public.missing_information,
  public.missing_information_requirements,
  public.clarification_questions,
  public.clarification_responses,
  public.requirement_briefs,
  public.checklist_tasks,
  public.readiness_assessments
from authenticated;

-- 3a. Direct-RLS operational tables
-- projects preserves archive-only lifecycle: NO DELETE granted to authenticated.
grant select, insert, update on public.projects to authenticated;
grant select, insert, update, delete on public.missing_information to authenticated;
grant select, insert, delete on public.missing_information_requirements to authenticated;
grant select, insert, update, delete on public.clarification_questions to authenticated;
grant select, insert, update, delete on public.checklist_tasks to authenticated;

-- 3b. Workflow-restricted tables (matches migration 000006 exactly)
grant select on
  public.project_sources,
  public.analysis_runs,
  public.analysis_run_sources,
  public.requirements,
  public.requirement_evidence,
  public.requirement_briefs,
  public.readiness_assessments
to authenticated;

grant select, insert on public.clarification_responses to authenticated;

-- ============================================================================
-- 4. Trigger Function EXECUTE Privilege Hygiene (No PUBLIC / anon / service_role)
-- ============================================================================

revoke execute on function public.set_updated_at() from public, anon, service_role;
revoke execute on function public.enforce_checklist_requirement_approved() from public, anon, service_role;
revoke execute on function public.enforce_clarification_question_associations() from public, anon, service_role;
revoke execute on function public.enforce_clarification_response_lifecycle() from public, anon, service_role;
revoke execute on function public.enforce_requirement_evidence_provenance() from public, anon, service_role;
revoke execute on function public.enforce_requirement_lifecycle_invariants() from public, anon, service_role;

-- ============================================================================
-- 5. Explicit RPC EXECUTE Grants (Authenticated Only on 13 Client RPCs)
-- ============================================================================

-- Keep internal supersession helper completely inaccessible to all API/app roles
revoke all on function public.supersede_pending_requirements(uuid, uuid) from public, anon, authenticated, service_role;

-- Explicitly revoke from PUBLIC, anon, and service_role; grant ONLY to authenticated
revoke all on function public.claim_analysis_run(uuid, text, text, text, text, jsonb, jsonb, integer) from public, anon, service_role;
grant execute on function public.claim_analysis_run(uuid, text, text, text, text, jsonb, jsonb, integer) to authenticated;

revoke all on function public.renew_analysis_run_lease(uuid, uuid, integer, integer) from public, anon, service_role;
grant execute on function public.renew_analysis_run_lease(uuid, uuid, integer, integer) to authenticated;

revoke all on function public.complete_analysis_run_persistence(uuid, uuid, integer, text, jsonb, jsonb, jsonb) from public, anon, service_role;
grant execute on function public.complete_analysis_run_persistence(uuid, uuid, integer, text, jsonb, jsonb, jsonb) to authenticated;

revoke all on function public.fail_analysis_run(uuid, uuid, integer, text, text) from public, anon, service_role;
grant execute on function public.fail_analysis_run(uuid, uuid, integer, text, text) to authenticated;

revoke all on function public.review_requirement_approval(uuid, text, text, boolean) from public, anon, service_role;
grant execute on function public.review_requirement_approval(uuid, text, text, boolean) to authenticated;

revoke all on function public.create_requirement_with_evidence(uuid, text, text, text, text, numeric, numeric, numeric, numeric, numeric, text, text, jsonb, text, jsonb) from public, anon, service_role;
grant execute on function public.create_requirement_with_evidence(uuid, text, text, text, text, numeric, numeric, numeric, numeric, numeric, text, text, jsonb, text, jsonb) to authenticated;

revoke all on function public.update_requirement_details(uuid, text, text, text, text, numeric, numeric, numeric, numeric, numeric, text, text, jsonb, text) from public, anon, service_role;
grant execute on function public.update_requirement_details(uuid, text, text, text, text, numeric, numeric, numeric, numeric, numeric, text, text, jsonb, text) to authenticated;

revoke all on function public.add_client_instruction_evidence(uuid, text, text, text, text, text) from public, anon, service_role;
grant execute on function public.add_client_instruction_evidence(uuid, text, text, text, text, text) to authenticated;

revoke all on function public.review_clarification_response_atomic(uuid, text, text, uuid[]) from public, anon, service_role;
grant execute on function public.review_clarification_response_atomic(uuid, text, text, uuid[]) to authenticated;

revoke all on function public.compute_project_readiness_metrics(uuid) from public, anon, service_role;
grant execute on function public.compute_project_readiness_metrics(uuid) to authenticated;

revoke all on function public.record_readiness_assessment(uuid, numeric, text, boolean, jsonb, jsonb, timestamptz) from public, anon, service_role;
grant execute on function public.record_readiness_assessment(uuid, numeric, text, boolean, jsonb, jsonb, timestamptz) to authenticated;

revoke all on function public.create_requirement_brief_version(uuid, text, text, jsonb, uuid[], uuid[], text) from public, anon, service_role;
grant execute on function public.create_requirement_brief_version(uuid, text, text, jsonb, uuid[], uuid[], text) to authenticated;

revoke all on function public.update_requirement_brief_section(uuid, text, text, text, text) from public, anon, service_role;
grant execute on function public.update_requirement_brief_section(uuid, text, text, text, text) to authenticated;
