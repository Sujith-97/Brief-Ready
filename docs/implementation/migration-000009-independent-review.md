# Final Pre-Deployment Security and Correctness Review: Migration `000009`

- **Review Stage:** `P4.2.6` Live Post-Deployment Update (following `P4.2.5` pre-deployment review and live `ubgompdlvsubvhatafao` verification)
- **Target Migration:** [`supabase/migrations/20261207000009_project_source_write_rpcs.sql`](../../supabase/migrations/20261207000009_project_source_write_rpcs.sql) (`337` lines)
- **Target Environment:** BriefReady Development (`ubgompdlvsubvhatafao`, PostgreSQL `17.12.0.002`) — **DEPLOYED & VERIFIED LIVE (`2026-12-07`)**
- **Deployment Verdict Status:** **Condition 1 (Live PG 17 Runtime & Concurrency Verification) SATISFIED; Conditions 2–4 remain active for P4.2 route integration, P4.4 analysis work, and Git checkpoint hygiene.**

---

## 1. Exact Files Inspected (Complete Read Verification)

1. [`docs/implementation/migration-000009-review.md`](migration-000009-review.md) (`527` lines)
2. [`docs/implementation/migration-000009-independent-review.md`](migration-000009-independent-review.md) (prior P4.2.3 revision)
3. [`supabase/migrations/20261207000009_project_source_write_rpcs.sql`](../../supabase/migrations/20261207000009_project_source_write_rpcs.sql) (`337` lines)
4. [`supabase/migrations/20261207000008_fix_analysis_run_greatest_least.sql`](../../supabase/migrations/20261207000008_fix_analysis_run_greatest_least.sql) (`417` lines — `claim_analysis_run`, `renew_analysis_run_lease`)
5. [`supabase/migrations/20261207000007_role_grants_and_privilege_hardening.sql`](../../supabase/migrations/20261207000007_role_grants_and_privilege_hardening.sql) (`137` lines)
6. [`supabase/migrations/20261207000002_project_sources_and_analysis_runs.sql`](../../supabase/migrations/20261207000002_project_sources_and_analysis_runs.sql) (`project_sources`, `analysis_run_sources` DDL/indexes/constraints)
7. [`supabase/migrations/20261207000006_security_and_transactional_remediation.sql`](../../supabase/migrations/20261207000006_security_and_transactional_remediation.sql) (DML revocations, provenance FKs, lock ordering)
8. [`supabase/migrations/20261207000001_fix_rls_and_trigger_hardening.sql`](../../supabase/migrations/20261207000001_fix_rls_and_trigger_hardening.sql) (`public.set_updated_at()`)
9. [`src/lib/validation/source-normalization.ts`](../../src/lib/validation/source-normalization.ts) (`105` lines)
10. [`src/lib/validation/project.ts`](../../src/lib/validation/project.ts) (`215` lines)
11. [`src/lib/validation/ai-analysis.ts`](../../src/lib/validation/ai-analysis.ts) (`188` lines)
12. [`src/services/project.service.ts`](../../src/services/project.service.ts) (`434` lines)
13. [`src/lib/api/db-errors.ts`](../../src/lib/api/db-errors.ts) (`233` lines), [`src/app/api/projects/[projectId]/sources/route.ts`](../../src/app/api/projects/%5BprojectId%5D/sources/route.ts) (`121` lines), [`src/services/types.ts`](../../src/services/types.ts) (`181` lines), [`src/types/database.ts`](../../src/types/database.ts), [`src/types/domain.ts`](../../src/types/domain.ts)
14. [`tests/unit/source-normalization.test.ts`](../../tests/unit/source-normalization.test.ts) (`419` lines)
15. [`tests/unit/sql-migrations-audit.test.ts`](../../tests/unit/sql-migrations-audit.test.ts) (`936` lines)

---

## 2. Status of Prior Findings (`M-1`, `M-2`, and Residual Findings)

### Resolved Findings

#### ✅ `M-1` (Resolved in P4.2.4 — Canonical Outer Whitespace Normalization & Validation Parity)
- **What changed:**
  - Created [`src/lib/validation/source-normalization.ts`](../../src/lib/validation/source-normalization.ts) defining `CANONICAL_OUTER_WHITESPACE_CHARS`, `normalizeSourceLabel()`, `normalizeSourceText()`, `createNormalizedSourceTextSchema()`, `normalizeStandaloneProjectSourceInput()`, and `serializeSourceForClaimAnalysisRun()`.
  - Updated [`projectSourceRawTextSchema`](../../src/lib/validation/project.ts#L46-L50) and [`checkProjectSourceLimits()`](../../src/lib/validation/project.ts#L172-L192) as well as [`analysisSourceInputSchema` and `runAnalysisRequestSchema`](../../src/lib/validation/ai-analysis.ts#L24-L43) to run through the identical `createNormalizedSourceTextSchema()` pipeline (`String.prototype.trim()` before `min(20)`/`max(50_000)` and `<= 180_000` aggregate calculation).
  - Updated [`create_project_source`](../../supabase/migrations/20261207000009_project_source_write_rpcs.sql#L25-L64) (`lines 46, 51, 58`) and [`update_project_source`](../../supabase/migrations/20261207000009_project_source_write_rpcs.sql#L181-L283) (`lines 259, 267, 275`) to strip the exact same `25`-code-point `c_trim_chars` set via `pg_catalog.btrim(..., c_trim_chars)` strictly before bounds checks and `pg_catalog.md5(...)`.
- **Verification of Character Set & PostgreSQL 17 Syntax:**
  - Exhaustively verified across all `65,536` BMP code points in Node (`0x0000..0xFFFF`): `String.fromCodePoint(cp).trim() === ''` matches the exact `25` characters in `CANONICAL_OUTER_WHITESPACE_CHARS`:
    - ASCII spaces (`0x0020`), tabs (`\t` / `0x0009`), LF (`\n` / `0x000A`), CR (`\r` / `0x000D` — handles CRLF `\r\n`), form feed (`\f` / `0x000C`), vertical tab (`\u000b` / `0x000B`), NBSP (`\u00a0`), Ogham (`\u1680`), Unicode spaces `\u2000`–`\u200a` (`11` code points), line/paragraph separators (`\u2028`, `\u2029`), NNBSP (`\u202f`), MMSP (`\u205f`), ideographic space (`\u3000`), and BOM (`\ufeff`).
  - Checked against PostgreSQL 17 official lexical specification (§4.1.2.2 *String Constants With C-Style Escapes*): `E'...'` supports `\t`, `\n`, `\r`, `\f`, and 4-digit `\uxxxx` Unicode escapes. Explicitly avoided `\v` (which PostgreSQL C-escape rules treat as literal `'v'`), using `\u000b` instead. Zero non-whitespace printable characters exist in decoded `c_trim_chars`.
  - Verified that **only** leading and trailing whitespace is removed; internal spaces, `\t`, LF (`\n`), CRLF (`\r\n`), and blank lines remain untouched across `createProjectSourceInputSchema`, `updateProjectSourceInputSchema`, `analysisSourceInputSchema`, `runAnalysisRequestSchema`, and `pg_catalog.btrim(..., c_trim_chars)`.
  - **Residual Integration Guard (Tracked under Condition 2):** Wait until P4.2 RPC wiring removes `checkProjectSourceLimits()` before `create_project_source()` in [`src/services/project.service.ts:380`](../../src/services/project.service.ts#L380); keeping that pre-check ahead of the RPC would still block idempotent retries on full projects (`10` sources / `180,000` chars). This is an integration-wiring item in `project.service.ts`, not a defect in Migration `000009`.

#### ✅ `M-2` (Resolved for App Integration; Direct-RPC Caveats on `000008` Documented Separately)
- **What changed:** Standardized `serializeSourceForClaimAnalysisRun()` ([`source-normalization.ts:74-83`](../../src/lib/validation/source-normalization.ts#L74-L83)) to normalize label and text identically to [`normalizeStandaloneProjectSourceInput()`](../../src/lib/validation/source-normalization.ts#L96-L105) and **intentionally omit `contentHash`**, leaving PostgreSQL as the sole hashing authority (`pg_catalog.md5(canonical_text)`).
- **Compatibility Confirmed (`claim_analysis_run` vs `create_project_source`):**
  - `claim_analysis_run()` ([`000008:189-211`](../../supabase/migrations/20261207000008_fix_analysis_run_greatest_least.sql#L189-L211)) computes `pg_catalog.md5(v_src_text)` when `contentHash` is omitted/empty and upserts against `uq_project_sources_dedup unique (project_id, source_type, source_label, content_hash)` ([`000002:19-20`](../../supabase/migrations/20261207000002_project_sources_and_analysis_runs.sql#L19-L20)).
  - Because Next.js validation outputs identical normalized `sourceLabel` and `sourceText` across `/api/projects/[projectId]/sources` and `/api/analysis`, both `000009` and `000008` compute identical MD5 hashes and deduplicate against the same row cleanly.
  - Inside `create_project_source()`, the dedup `SELECT` ([`000009:84-108`](../../supabase/migrations/20261207000009_project_source_write_rpcs.sql#L84-L108)) runs strictly **before** the `>= 10` count check and `> 180,000` char check (`lines 119–125`), allowing full-capacity idempotent retries to replay `{ replayed: true, source }`.

---

### Unresolved Findings (Non-Blocking for `000009` Deployment)

#### Medium — Unresolved Direct-RPC Weaknesses in Existing `claim_analysis_run()` (`000008`, Intentionally Unmodified)
- **Severity:** **Medium** *(Follow-up required in a separate future migration prior to/with `P4.4`, without modifying `000008`)*
- **Locations:** [`20261207000008:76-80, 184-211`](../../supabase/migrations/20261207000008_fix_analysis_run_greatest_least.sql#L76-L211)
- **Details:**
  1. Direct PostgREST callers invoking `claim_analysis_run()` without Next.js Zod validation encounter single-arg `pg_catalog.btrim(text)` (only strips `' '` / `0x20`), rather than `c_trim_chars`.
  2. `000008` line `189` still accepts a caller-supplied non-empty `v_src->>'contentHash'`, which would diverge from `000009`'s MD5 hash if forged by a direct RPC caller.
  3. `000008` line `185` reads `v_src->>'sourceType'` without line `77`'s `coalesce(nullif(..., ''), 'document')` fallback.
  4. `claim_analysis_run()` validates `1..10` sources / `<= 180,000` chars per run (`p_sources`) rather than project-wide across pre-existing `project_sources` rows.
- **Required Follow-Up:** Propose a standalone hardening replacement for `claim_analysis_run()` alongside `000010` / `P4.4` (`/api/analysis` persistence) that applies `c_trim_chars`, ignores untrusted `contentHash` (always computing `pg_catalog.md5`), and adds the `'document'` fallback on insert.

#### ✅ Live PostgreSQL 17 Runtime & Behavioral Execution (Satisfied in `P4.2.6`, `2026-12-07`)
- **Resolved Status:** Migration `000009` was pushed to `ubgompdlvsubvhatafao` via `supabase db push --remote=ubgompdlvsubvhatafao --yes` (exit `0`), and verified across system catalogs (`postgres` owner, `SECURITY DEFINER`, `search_path=""`, `authenticated`-only `EXECUTE`, `SELECT`-only `project_sources`), PG 17 `E'...\u000b...\ufeff'` UTF-8 `btrim(..., c_trim_chars)` checks (`trim_set_len = 25`), and `9/9` live behavioral/concurrency HTTP test groups using isolated `p426_*@example.test` users (subsequently cleaned up while retaining all `29` synthetic fixtures; see [`supabase-development-state.md` Section 10](../deployment/supabase-development-state.md#10-migration-000009-deployment--live-verification-log-p426-2026-12-07)).

#### Low — Integration Items Required When Replacing `501` Placeholders (`L-1`, `L-2`, `L-3`, `L-4`)
- **`L-1` (`p_project_id` Route Scoping on `PATCH`):** [`update_project_source`](../../supabase/migrations/20261207000009_project_source_write_rpcs.sql#L168-L173) scopes safely by `owner_id = auth.uid()` without taking `p_project_id`; [`SupabaseProjectService.updateProjectSource`](../../src/services/project.service.ts#L392-L431) must retain its `projectId`-scoped lookup (`eq("id", sourceId).eq("project_id", projectId).eq("owner_id", userId)`) before invoking the RPC so User A cannot mutate a source from Project B via Project A's URL.
- **`L-2` (Replay Status & UI Deduplication):** [`POST /api/projects/[projectId]/sources`](../../src/app/api/projects/%5BprojectId%5D/sources/route.ts#L71-L79) currently hardcodes `201` without `meta.replayed`, and [`project-workspace-shell.tsx:370`](../../src/components/projects/project-workspace-shell.tsx#L370) prepends blindly (`[payload.data!.source!, ...prev]`), which would duplicate items in UI state on replay unless upserted by `id`.
- **`L-3` (Case-Sensitive vs Case-Insensitive Labels):** `uq_project_sources_dedup` is case-sensitive on `source_label`, whereas `analysis_run_sources` enforces unique `(analysis_run_id, source_type, lower(btrim(source_label)))` ([`000002:190-191`](../../supabase/migrations/20261207000002_project_sources_and_analysis_runs.sql#L190-L191)). UI/service multi-source selection must guard against selecting case-colliding labels simultaneously.
- **`L-4` (`update_project_source` on Rare `'clarification'` Rows):** Unedited `v_source.source_type = 'clarification'` fails `not in ('transcript', 'document', 'email', 'note')` ([`000009:262`](../../supabase/migrations/20261207000009_project_source_write_rpcs.sql#L262)), whereas passing `p_source_type = 'note'` could reclassify an unreferenced row. Practically mitigated because `claim_analysis_run()` links `analysis_run_sources` immediately, hitting `[CONFLICT]` at lines `246–256`.

---

## 3. SQL Security and Privilege Verification (`000009` + `000007`)

| Control | `public.create_project_source` | `public.update_project_source` | Verification Reference |
| :--- | :---: | :---: | :--- |
| `SECURITY DEFINER` | Yes | Yes | [`000009:19, 176`](../../supabase/migrations/20261207000009_project_source_write_rpcs.sql#L19) |
| Empty `search_path` (`''`) | Yes | Yes | [`000009:20, 177`](../../supabase/migrations/20261207000009_project_source_write_rpcs.sql#L20) |
| Schema-qualified refs | Yes (`auth.uid()`, `public.*`, `pg_catalog.*`) | Yes (`auth.uid()`, `public.*`, `pg_catalog.*`) | [`000009:26-159, 182-321`](../../supabase/migrations/20261207000009_project_source_write_rpcs.sql#L26-L159) |
| Function owner | `postgres` | `postgres` | [`000009:330-331`](../../supabase/migrations/20261207000009_project_source_write_rpcs.sql#L330-L331) |
| `authenticated` `EXECUTE` | Granted | Granted | [`000009:334, 337`](../../supabase/migrations/20261207000009_project_source_write_rpcs.sql#L334) |
| `PUBLIC` / `anon` / `service_role` | Explicitly `REVOKED` | Explicitly `REVOKED` | [`000009:333, 336`](../../supabase/migrations/20261207000009_project_source_write_rpcs.sql#L333) |
| `public.project_sources` table DML | Preserved `SELECT`-only (`000007`) | Preserved `SELECT`-only (`000007`) | [`000007:24, 36, 46, 70`](../../supabase/migrations/20261207000007_role_grants_and_privilege_hardening.sql#L24-L70) |
| Ownership & cross-tenant oracle | `owner_id = v_user_id`; uniform `P0002` | `owner_id = v_user_id` before & during lock; uniform `P0002` | [`000009:71-75, 211-239`](../../supabase/migrations/20261207000009_project_source_write_rpcs.sql#L211-L239) |
| Archived project blocking | `v_project.status = 'archived'` -> `[CONFLICT]` | `v_project.status = 'archived'` -> `[CONFLICT]` | [`000009:78-80, 241-243`](../../supabase/migrations/20261207000009_project_source_write_rpcs.sql#L78-L80) |

---

## 4. Concurrency and Locking Assessment

- **Canonical Lock Order Verified:** All RPCs across `000005`–`000009` acquire parent `public.projects p ... FOR UPDATE` strictly before child locks/writes (`create_project_source`: `projects FOR UPDATE` -> `project_sources`; `update_project_source`: unlocked `project_id` lookup -> `projects FOR UPDATE` -> `project_sources FOR UPDATE`; `claim_analysis_run`: `projects FOR UPDATE` -> `analysis_runs FOR UPDATE` -> `project_sources` -> `analysis_run_sources`). Direct `UPDATE` on `public.projects` only locks `projects` (`trg_projects_updated_at -> public.set_updated_at()`). Zero lock-inversion deadlock cycles exist.
- **Limit & Dedup Serialization:** Concurrent `create_project_source` calls for the same project block on `projects FOR UPDATE`; under `READ COMMITTED`, `v_existing`, `pg_catalog.count(*)`, and `pg_catalog.sum(ps.char_count)` observe prior committed rows before checking `10` / `180,000` caps or inserting, preventing cap bypasses and `23505` duplicate errors.
- **Provenance Immutability Race Safety:** Because `claim_analysis_run()` holds `projects FOR UPDATE` across inserting `analysis_run_sources(project_source_id)` and `update_project_source()` acquires `projects FOR UPDATE` -> `project_sources FOR UPDATE` before running `EXISTS (...)` on `public.analysis_run_sources` and `public.requirement_evidence` ([`000009:246-256`](../../supabase/migrations/20261207000009_project_source_write_rpcs.sql#L246-L256)), concurrent claims cannot leave an update sneaking through ahead of provenance commitment without strictly ordering before or aborting with `[CONFLICT]`.

---

## 5. Application Compatibility Assessment

- **Return Shapes:** `create_project_source` emits camelCase `jsonb { replayed, source }` matching [`ProjectSource`](../../src/types/domain.ts#L39-L49); `update_project_source` returns snake_case `public.project_sources` matching `mapProjectSourceRow()` ([`project.service.ts:78-90`](../../src/services/project.service.ts#L78-L90)).
- **Error-Tag Translation:** Audited all 15 raised exceptions in `000009` against [`translateDatabaseError()`](../../src/lib/api/db-errors.ts#L24-L170); zero messages trigger `RAW_DB_INTERNAL_PATTERN`, mapping cleanly to `401`, `400`, `404` (`P0002`), `409`, and `422`.
- **Current `501` Placeholders ([`project.service.ts:363-431`](../../src/services/project.service.ts#L363-L431)):** Still safely throw `NotImplementedServiceError` until `000009` is applied. Upon integration:
  - Remove pre-RPC `checkProjectSourceLimits()` from `SupabaseProjectService.createProjectSource` (`L380`) so idempotent replays on full projects are not falsely blocked (`M-1` integration note).
  - Keep `projectId` scoping on `updateProjectSource` (`L-1`).
  - Handle `{ replayed }` (`200` + `meta.replayed: true`) in `POST /sources` and upsert by `source.id` in [`project-workspace-shell.tsx:370`](../../src/components/projects/project-workspace-shell.tsx#L370) (`L-2`).

---

## 6. Verification Completed (`P4.2.6`) & Remaining Tests

**Completed Live Against `ubgompdlvsubvhatafao` (`2026-12-07`, isolated `p426_*@example.test` users, `29` synthetic rows retained intact):**
1. Direct `INSERT`/`UPDATE`/`DELETE` failed (`42501`) for `anon`, `service_role`, and `authenticated`; `anon`/`service_role` rejected on both `000009` RPCs (`ACL` + `SELECT` isolation confirmed).
2. Live PostgreSQL 17 runtime `pg_catalog.btrim(..., c_trim_chars)` stripped spaces, `\t`, LF, CRLF, `\f`, `\u000b`, NBSP, `\u2028`, `\u3000`, and BOM (`\ufeff`), rejected whitespace-only/`<20`/`>50,000` inputs, preserved `'v'` + internal `\r\n\t`, accepted `50,000` trimmed max, and produced identical MD5 hashes across `create_project_source()`, `update_project_source()`, and `claim_analysis_run()`.
3. Ownership isolation (`P0002`), archived lockout (`[CONFLICT]`), `10`-source / `180,000`-char limits, replay at `10/10`, update target-row subtraction, duplicate collision (`[CONFLICT]`), provenance immutability (`analysis_run_sources` & `requirement_evidence` -> `[CONFLICT]`), and parallel concurrency races (`concCount=2/4`, `concDedup=1/4`, `concChars=1/2`, `claim` vs `update` `0` deadlocks / `0` `23505`) all passed.

**Still Required Upon P4.2 App Integration (Wiring `501` -> RPC):**
- Update [`tests/unit/project-service.test.ts`](../../tests/unit/project-service.test.ts) with mocked `.rpc("create_project_source")` (`201` created, `200` + `meta.replayed: true` replay at capacity) and `.rpc("update_project_source")` (`200`, `404` on `projectId` mismatch, `409` on archived/analyzed/duplicate, `422` on limits), followed by authenticated SSR route verification once `POST`/`PATCH /api/projects/[projectId]/sources` are enabled.

---

## 7. Git Checkpoint Preparation & Proposed Commit Breakdown (Read-Only Inventory)

Checked branch `sujith/ai-requirement-intelligence` (tracking `origin/sujith/ai-requirement-intelligence` at `1adf6c7`; existing migrations `000001`–`000008` unmodified). **No files were staged or committed during this review.**

1. **Commit 1 — `docs(db,plan): document live development schema and phase 4 architecture decisions` (Step 3, Step 4, Step 4.1):**
   - `docs/deployment/supabase-development-state.md`
   - `docs/implementation/phase-4-integration-plan.md`
   - `docs/implementation/phase-4-architecture-decisions.md`
2. **Commit 2 — `feat(backend): add authenticated SSR supabase context and error translation foundation` (P4.1):**
   - `src/lib/supabase/server.ts`, `src/lib/auth/session.ts`, `src/lib/api/db-errors.ts`, `src/lib/api/errors.ts`, `src/lib/api/handler.ts`
   - `src/services/supabase-service.ts`, `src/services/index.ts`, `src/services/brief.service.ts`, `src/services/checklist.service.ts`, `src/services/clarification.service.ts`, `src/services/readiness.service.ts`, `src/services/requirement.service.ts` *(plus P4.1 `ServiceContext`/`requestId` hunks from `src/services/types.ts` via `git add -p`)*
   - `src/app/api/brief/route.ts`, `src/app/api/clarifications/route.ts`, `src/app/api/readiness/route.ts`, `src/app/api/requirements/route.ts`, `src/app/api/tasks/route.ts`
   - `tests/unit/backend-foundation.test.ts`, `tests/integration/api-routes.test.ts`
3. **Commit 3 — `feat(projects): implement Supabase project CRUD and read-only source wiring` (P4.2):**
   - `src/types/domain.ts`, `src/services/types.ts` *(P4.2 CRUD/source interface)*, `src/services/project.service.ts`
   - `src/app/api/projects/route.ts`, `src/app/api/projects/[projectId]/route.ts`, `src/app/api/projects/[projectId]/sources/route.ts`
   - `src/app/(workspace)/projects/page.tsx`, `src/components/projects/projects-list-client.tsx`, `src/components/projects/project-form.tsx`, `src/components/projects/project-workspace-shell.tsx`
   - `docs/API_CONTRACTS.md`, `tests/unit/project-service.test.ts` *(plus P4.2 project/source schemas from `src/lib/validation/project.ts` if split via `git add -p`, or committed cleanly prior to Commit 4)*
4. **Commit 4 — `feat(db,validation): add migration 000009 source write RPCs, normalization, and live verification docs` (`P4.2.1–P4.2.6`):**
   - `supabase/migrations/20261207000009_project_source_write_rpcs.sql`
   - `src/lib/validation/source-normalization.ts`, `src/lib/validation/index.ts`, `src/lib/validation/project.ts` *(P4.2.4 canonical schema unification)*, `src/lib/validation/ai-analysis.ts`
   - `tests/unit/sql-migrations-audit.test.ts`, `tests/unit/source-normalization.test.ts`
   - `docs/implementation/migration-000009-review.md`, `docs/implementation/migration-000009-independent-review.md`, `docs/deployment/supabase-development-state.md` *(note: P4.2.6 updates alongside Commit 1 baseline, or stage baseline in Commit 1 and `000009` updates in Commit 4 via `git add -p`)*
5. **Unrelated / Untracked Workspace Artifacts — EXCLUDE from commits (or clean separately):**
   - `pnpm-lock.yaml` (`185,919` bytes, generated `2026-12-07 21:14`; repo uses npm `package-lock.json`)
   - `pnpm-workspace.yaml` (`135` bytes, generated `2026-12-07 21:14`)

---

## 8. Deployment Condition Checklist Status (`P4.2.6` Update)

Migration [`20261207000009_project_source_write_rpcs.sql`](../../supabase/migrations/20261207000009_project_source_write_rpcs.sql) is **deployed and verified live on `ubgompdlvsubvhatafao`**. Condition status before workspace route enablement:
1. ✅ **Live PG 17 Runtime Verification (`SATISFIED` in `P4.2.6`):** Executed catalog, ACL, UTF-8 `btrim(..., c_trim_chars)`, dedup/replay, provenance-immutability, and concurrent lock tests against `ubgompdlvsubvhatafao` with isolated test users while retaining all `29` synthetic fixtures.
2. **P4.2 Service/Route/UI Integration Safeguards (Pending next step — Mandatory Before Removing `501`):**
   - Add RPC definitions to `src/types/database.ts`, remove pre-RPC `checkProjectSourceLimits()` in `SupabaseProjectService.createProjectSource` (`src/services/project.service.ts:380`) so capacity-full duplicate retries replay via SQL, retain `projectId` ownership scoping on `updateProjectSource` (`L-1`), and return `200` + `meta.replayed: true` + UI `id` upsert (`L-2`).
3. **P4.4 Analysis Alignment (Queued — Mandatory Before Enabling `claim_analysis_run()` Flow):** Use `serializeSourceForClaimAnalysisRun()` (omitting `contentHash`) from `/api/analysis`, and schedule follow-up direct-RPC hardening for `claim_analysis_run()` (`c_trim_chars` + ignoring untrusted `contentHash` + `sourceType` insert fallback) in a future migration without touching `000008`.
4. **Repository Hygiene (Pending commit stage):** Exclude unrelated generated files (`pnpm-lock.yaml`, `pnpm-workspace.yaml`) from feature commits.
