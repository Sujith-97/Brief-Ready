-- Phase 7: Non-destructive performance indexes and brief version uniqueness
-- Safe additive migration: creates indexes on child project_id foreign keys and
-- prevents duplicate (project_id, version) rows in requirement_briefs.

create index if not exists idx_evidence_project_id
  on public.requirement_evidence(project_id);

create index if not exists idx_clarification_responses_project_id
  on public.clarification_responses(project_id);

create unique index if not exists idx_requirement_briefs_project_version
  on public.requirement_briefs(project_id, version);
