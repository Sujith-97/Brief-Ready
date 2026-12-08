import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CANONICAL_OUTER_WHITESPACE_CHARS } from "@/lib/validation";

const MIGRATIONS_DIR = join(process.cwd(), "supabase", "migrations");

function decodePgEscapeString(escapedBody: string): string {
  let out = "";
  let i = 0;
  while (i < escapedBody.length) {
    if (escapedBody[i] !== "\\") {
      out += escapedBody[i];
      i++;
      continue;
    }
    const next = escapedBody[i + 1];
    if (next === "t") {
      out += "\t";
      i += 2;
    } else if (next === "n") {
      out += "\n";
      i += 2;
    } else if (next === "r") {
      out += "\r";
      i += 2;
    } else if (next === "f") {
      out += "\f";
      i += 2;
    } else if (next === "b") {
      out += "\b";
      i += 2;
    } else if (next === "u") {
      const hex = escapedBody.slice(i + 2, i + 6);
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
        throw new Error(`Invalid Unicode escape in PostgreSQL E-string near: ${escapedBody.slice(i, i + 8)}`);
      }
      out += String.fromCharCode(Number.parseInt(hex, 16));
      i += 6;
    } else if (next) {
      // Postgres E'...' turns unknown \c (including \v!) into literal c
      out += next;
      i += 2;
    } else {
      throw new Error("Trailing backslash in PostgreSQL E-string literal.");
    }
  }
  return out;
}

function readMigration(filename: string): string {
  return readFileSync(join(MIGRATIONS_DIR, filename), "utf8");
}

function extractFunctionBody(sql: string, fnName: string): string {
  const escaped = fnName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = sql.match(
    new RegExp(
      `create or replace function public\\.${escaped}\\([\\s\\S]*?as \\$\\$([\\s\\S]*?)\\$\\$;`,
      "i",
    ),
  );
  if (!match?.[1]) {
    throw new Error(`Could not locate function public.${fnName} in SQL.`);
  }
  return match[1];
}

function lexSqlBalanced(sql: string, file: string): void {
  let i = 0;
  let parens = 0;
  let inSingle = false;
  let inDollar = false;
  let inLineComment = false;
  let inBlockComment = false;

  while (i < sql.length) {
    if (inLineComment) {
      if (sql[i] === "\n") inLineComment = false;
      i++;
      continue;
    }
    if (inBlockComment) {
      if (sql[i] === "*" && sql[i + 1] === "/") {
        inBlockComment = false;
        i += 2;
        continue;
      }
      i++;
      continue;
    }
    if (inSingle) {
      if (sql[i] === "'" && sql[i + 1] === "'") {
        i += 2;
        continue;
      }
      if (sql[i] === "'") inSingle = false;
      i++;
      continue;
    }
    if (inDollar) {
      if (sql[i] === "$" && sql[i + 1] === "$") {
        inDollar = false;
        i += 2;
        continue;
      }
      i++;
      continue;
    }
    if (sql[i] === "-" && sql[i + 1] === "-") {
      inLineComment = true;
      i += 2;
      continue;
    }
    if (sql[i] === "/" && sql[i + 1] === "*") {
      inBlockComment = true;
      i += 2;
      continue;
    }
    if (sql[i] === "'") {
      inSingle = true;
      i++;
      continue;
    }
    if (sql[i] === "$" && sql[i + 1] === "$") {
      inDollar = true;
      i += 2;
      continue;
    }
    if (sql[i] === "(") parens++;
    if (sql[i] === ")") {
      parens--;
      if (parens < 0) {
        throw new Error(`${file}: unbalanced closing parenthesis at ${i}`);
      }
    }
    i++;
  }

  expect({
    file,
    inSingle,
    inDollar,
    inBlockComment,
    parens,
  }).toEqual({
    file,
    inSingle: false,
    inDollar: false,
    inBlockComment: false,
    parens: 0,
  });
}

describe("B3 & B3.2 SQL migration static security and contract audit", () => {
  const migrationFiles = readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith(".sql"))
    .sort();
  const remediationSql = readMigration(
    "20261207000006_security_and_transactional_remediation.sql",
  );
  const roleGrantsSql = readMigration(
    "20261207000007_role_grants_and_privilege_hardening.sql",
  );
  const greatestLeastFixSql = readMigration(
    "20261207000008_fix_analysis_run_greatest_least.sql",
  );
  const sourceWriteRpcsSql = readMigration(
    "20261207000009_project_source_write_rpcs.sql",
  );
  const finalizedBriefImmutabilitySql = readMigration(
    "20261207000010_enforce_finalized_brief_immutability.sql",
  );
  const checklistGenSql = readMigration(
    "20261207000011_checklist_task_generation.sql",
  );
  const hardeningAndScaleSql = readMigration(
    "20261208000001_backend_integrity_and_scale_hardening.sql",
  );

  it("keeps baseline untouched, orders migrations chronologically, and passes balanced SQL lexing", () => {
    expect(migrationFiles).toEqual([
      "20261205000001_initial_schema.sql",
      "20261207000001_fix_rls_and_trigger_hardening.sql",
      "20261207000002_project_sources_and_analysis_runs.sql",
      "20261207000003_requirements_lifecycle_evidence_and_conflicts.sql",
      "20261207000004_readiness_metrics_and_checklist_refinements.sql",
      "20261207000005_transactional_rpcs.sql",
      "20261207000006_security_and_transactional_remediation.sql",
      "20261207000007_role_grants_and_privilege_hardening.sql",
      "20261207000008_fix_analysis_run_greatest_least.sql",
      "20261207000009_project_source_write_rpcs.sql",
      "20261207000010_enforce_finalized_brief_immutability.sql",
      "20261207000011_checklist_task_generation.sql",
      "20261208000001_backend_integrity_and_scale_hardening.sql",
    ]);

    for (const file of migrationFiles) {
      const sql = readMigration(file);
      lexSqlBalanced(sql, file);
      expect(sql).not.toMatch(
        /importance_percentage|importancePercentage|superseded_by_requirement_id/i,
      );
    }
  });

  it("C1 & H1: fixes NULL-safe supersession check, revokes direct requirements DML, and revokes direct supersede_pending_requirements execute", () => {
    const lifecycleFn = extractFunctionBody(
      remediationSql,
      "enforce_requirement_lifecycle_invariants",
    );
    expect(lifecycleFn).toMatch(
      /current_setting\('briefready\.allow_system_supersede',\s*true\)\s+is\s+distinct\s+from\s+'true'/i,
    );
    expect(lifecycleFn).toMatch(
      /v_supersede_mode\s*<>\s*'supersede_pending'\s*or\s*v_supersede_status\s*<>\s*'running'/i,
    );

    expect(remediationSql).toMatch(
      /revoke\s+insert,\s*update,\s*delete\s+on\s+public\.requirements\s+from\s+public,\s*anon,\s*authenticated/i,
    );
    expect(remediationSql).toMatch(
      /revoke\s+all\s+on\s+function\s+public\.supersede_pending_requirements\(uuid,\s*uuid\)\s+from\s+public,\s*anon,\s*authenticated/i,
    );
    expect(remediationSql).not.toMatch(
      /grant\s+execute\s+on\s+function\s+public\.supersede_pending_requirements/i,
    );
  });

  it("H2: enforces canonical projects -> analysis_runs FOR UPDATE lock ordering across claim, complete, and fail RPCs", () => {
    for (const fnName of [
      "claim_analysis_run",
      "complete_analysis_run_persistence",
      "fail_analysis_run",
    ]) {
      const body = extractFunctionBody(remediationSql, fnName);
      const projectLockIndex = body.search(
        /from public\.projects p[^;]*?for update/i,
      );
      const runLockIndex = body.search(
        /from public\.analysis_runs ar[^;]*?for update/i,
      );
      expect(projectLockIndex).toBeGreaterThan(-1);
      expect(runLockIndex).toBeGreaterThan(-1);
      expect(projectLockIndex).toBeLessThan(runLockIndex);
    }
  });

  it("H3: revokes direct authenticated DML bypasses on protected tables while gating clarification inserts to pending_review", () => {
    for (const tableName of [
      "project_sources",
      "analysis_runs",
      "analysis_run_sources",
      "requirements",
      "requirement_evidence",
      "requirement_briefs",
      "readiness_assessments",
    ]) {
      expect(remediationSql).toMatch(
        new RegExp(
          `revoke\\s+insert,\\s*update,\\s*delete\\s+on\\s+public\\.${tableName}\\s+from\\s+public,\\s*anon,\\s*authenticated`,
          "i",
        ),
      );
      expect(remediationSql).toMatch(
        new RegExp(
          `grant\\s+select\\s+on\\s+public\\.${tableName}\\s+to\\s+authenticated`,
          "i",
        ),
      );
    }

    expect(remediationSql).toMatch(
      /revoke\s+update,\s*delete\s+on\s+public\.clarification_responses\s+from\s+public,\s*anon,\s*authenticated/i,
    );
    expect(remediationSql).toMatch(
      /review_status\s*=\s*'pending_review'[\s\S]*cardinality\(evidence_target_requirement_ids\)\s*=\s*0/i,
    );
  });

  it("H4: enforces complete_analysis_run_persistence summary, tempKey uniqueness/resolution, and authoritative snapshot FK without NULL bypass", () => {
    const completeFn = extractFunctionBody(
      remediationSql,
      "complete_analysis_run_persistence",
    );
    expect(completeFn).toMatch(/analysisSummary is required and cannot be blank/i);
    expect(completeFn).toMatch(/Duplicate requirement tempKey/i);
    expect(completeFn).toMatch(/Duplicate missing-decision tempKey/i);
    expect(completeFn).toMatch(/Duplicate clarification tempKey/i);
    expect(completeFn).toMatch(/references unresolved requirement tempKey/i);
    expect(completeFn).toMatch(/references unresolved targetMissingDecisionTempKey/i);
    expect(completeFn).toMatch(/references unresolved targetRequirementTempKey/i);
    expect(completeFn).toMatch(/cites mismatched analysisRunId/i);
    expect(completeFn).toMatch(/does not match source snapshot/i);
    // Authoritative values populated from v_ars rather than payload overrides
    expect(completeFn).toMatch(/v_ars\.source_type,\s*v_ars\.source_label,/i);
    expect(completeFn).toMatch(/v_ars\.project_source_id,/i);

    // Composite FK checks 7 NOT-NULL-in-AI-branch columns; project_source_id uses its own FK
    expect(remediationSql).toMatch(
      /add constraint fk_requirement_evidence_authoritative_run_slot[\s\S]*?foreign key\s*\(\s*analysis_run_source_id,\s*analysis_run_id,\s*source_temp_key,\s*project_id,\s*owner_id,\s*source_type,\s*source_label\s*\)/i,
    );
    expect(remediationSql).toMatch(
      /add constraint fk_requirement_evidence_project_source_owned[\s\S]*?foreign key\s*\(project_source_id,\s*project_id,\s*owner_id\)/i,
    );
  });

  it("H5 & M3: enforces terminal clarification decisions, NULL-element denial, sorted locking, and rejection of superseded/rejected targets", () => {
    const clarTriggerFn = extractFunctionBody(
      remediationSql,
      "enforce_clarification_response_lifecycle",
    );
    expect(clarTriggerFn).toMatch(
      /if old\.review_status in \('approved', 'rejected'\)/i,
    );
    expect(clarTriggerFn).toMatch(
      /Approved clarification response cannot be unapproved while requirement evidence references it/i,
    );

    const clarReviewRpc = extractFunctionBody(
      remediationSql,
      "review_clarification_response_atomic",
    );
    expect(clarReviewRpc).toMatch(
      /array_position\(p_evidence_target_requirement_ids,\s*null\) is not null/i,
    );
    expect(clarReviewRpc).toMatch(/order by tid/i);
    expect(clarReviewRpc).toMatch(
      /v_target_req\.approval_status in \('superseded', 'rejected'\)/i,
    );
  });

  it("M1, M2, M4 & L1: enforces auth.uid() readiness ownership, SQL source char limits, non-empty text constraints, and reviewer note preservation", () => {
    expect(remediationSql).toMatch(
      /drop function if exists public\.compute_project_readiness_metrics\(uuid,\s*uuid\)/i,
    );
    const readinessFn = extractFunctionBody(
      remediationSql,
      "compute_project_readiness_metrics",
    );
    expect(readinessFn).toMatch(/v_user_id uuid := auth\.uid\(\)/i);
    expect(readinessFn).toMatch(/using errcode = 'P0002'/i);

    const claimFn = extractFunctionBody(remediationSql, "claim_analysis_run");
    expect(claimFn).toMatch(/v_char_count < 20 or v_char_count > 50000/i);
    expect(claimFn).toMatch(/v_total_char_count > 180000/i);
    expect(claimFn).toMatch(
      /model_name = coalesce\(nullif\(pg_catalog\.btrim\(p_model_name\), ''\), model_name\)/i,
    );

    expect(remediationSql).toMatch(/chk_requirements_title_nonempty/i);
    expect(remediationSql).toMatch(/chk_requirements_description_nonempty/i);
    expect(remediationSql).toMatch(
      /chk_requirement_evidence_source_label_nonempty/i,
    );
    expect(remediationSql).toMatch(/chk_requirement_evidence_excerpt_nonempty/i);

    expect(remediationSql).toMatch(
      /create or replace function public\.review_requirement_approval\([\s\S]*?p_clear_notes boolean default false/i,
    );
    const approvalFn = extractFunctionBody(
      remediationSql,
      "review_requirement_approval",
    );
    expect(approvalFn).toMatch(/when coalesce\(p_clear_notes, false\) then null/i);
    expect(approvalFn).toMatch(
      /when v_trimmed_notes is not null then v_trimmed_notes\s+else reviewer_notes/i,
    );
  });

  it("Phase 3.1.1 (000007): enforces zero service_role access, tight public schema ACL, trigger execute hygiene, and preserved authenticated least-privilege access", () => {
    const allTables = [
      "projects",
      "project_sources",
      "analysis_runs",
      "analysis_run_sources",
      "requirements",
      "requirement_evidence",
      "missing_information",
      "missing_information_requirements",
      "clarification_questions",
      "clarification_responses",
      "requirement_briefs",
      "checklist_tasks",
      "readiness_assessments",
    ] as const;

    const triggerFunctions = [
      "set_updated_at()",
      "enforce_checklist_requirement_approved()",
      "enforce_clarification_question_associations()",
      "enforce_clarification_response_lifecycle()",
      "enforce_requirement_evidence_provenance()",
      "enforce_requirement_lifecycle_invariants()",
    ] as const;

    const clientRpcs = [
      "claim_analysis_run(uuid, text, text, text, text, jsonb, jsonb, integer)",
      "renew_analysis_run_lease(uuid, uuid, integer, integer)",
      "complete_analysis_run_persistence(uuid, uuid, integer, text, jsonb, jsonb, jsonb)",
      "fail_analysis_run(uuid, uuid, integer, text, text)",
      "review_requirement_approval(uuid, text, text, boolean)",
      "create_requirement_with_evidence(uuid, text, text, text, text, numeric, numeric, numeric, numeric, numeric, text, text, jsonb, text, jsonb)",
      "update_requirement_details(uuid, text, text, text, text, numeric, numeric, numeric, numeric, numeric, text, text, jsonb, text)",
      "add_client_instruction_evidence(uuid, text, text, text, text, text)",
      "review_clarification_response_atomic(uuid, text, text, uuid[])",
      "compute_project_readiness_metrics(uuid)",
      "record_readiness_assessment(uuid, numeric, text, boolean, jsonb, jsonb, timestamptz)",
      "create_requirement_brief_version(uuid, text, text, jsonb, uuid[], uuid[], text)",
      "update_requirement_brief_section(uuid, text, text, text, text)",
    ] as const;

    type Priv = "select" | "insert" | "update" | "delete";
    const expectedAuthPrivileges: Record<(typeof allTables)[number], Priv[]> = {
      projects: ["select", "insert", "update"],
      missing_information: ["select", "insert", "update", "delete"],
      missing_information_requirements: ["select", "insert", "delete"],
      clarification_questions: ["select", "insert", "update", "delete"],
      checklist_tasks: ["select", "insert", "update", "delete"],
      project_sources: ["select"],
      analysis_runs: ["select"],
      analysis_run_sources: ["select"],
      requirements: ["select"],
      requirement_evidence: ["select"],
      clarification_responses: ["select", "insert"],
      requirement_briefs: ["select"],
      readiness_assessments: ["select"],
    };

    const strippedSql = roleGrantsSql
      .replace(/--.*$/gm, "")
      .replace(/\/\*[\s\S]*?\*\//g, "");
    const statements = strippedSql
      .split(";")
      .map((s) => s.trim().replace(/\s+/g, " "))
      .filter(Boolean);

    type Role = "public" | "anon" | "authenticated" | "service_role";
    const schemaAcl: Record<Role, { usage: boolean; create: boolean }> = {
      public: { usage: true, create: false },
      anon: { usage: true, create: false },
      authenticated: { usage: true, create: false },
      service_role: { usage: true, create: false },
    };

    const tableMatrix = new Map<string, Record<Role, Set<Priv>>>();
    for (const tbl of allTables) {
      tableMatrix.set(tbl, {
        public: new Set<Priv>(),
        anon: new Set<Priv>(),
        authenticated: new Set<Priv>(),
        service_role: new Set<Priv>(),
      });
    }

    const fnExec = new Map<string, Record<Role, boolean>>([
      [
        "supersede_pending_requirements(uuid, uuid)",
        {
          public: false,
          anon: false,
          authenticated: false,
          service_role: false,
        },
      ],
    ]);
    for (const sig of triggerFunctions) {
      // Postgres default proacl=null grants EXECUTE via PUBLIC until revoked
      fnExec.set(sig, {
        public: true,
        anon: true,
        authenticated: true,
        service_role: true,
      });
    }
    for (const sig of clientRpcs) {
      fnExec.set(sig, {
        public: false,
        anon: false,
        authenticated: true,
        service_role: false,
      });
    }

    const getTableEntry = (name: string) => {
      const entry = tableMatrix.get(name);
      if (!entry) {
        throw new Error(`Unknown table in 000007: ${name}`);
      }
      return entry;
    };
    const getFnEntry = (sig: string) => {
      const entry = fnExec.get(sig);
      if (!entry) {
        throw new Error(`Unknown function signature in 000007: ${sig}`);
      }
      return entry;
    };

    for (const stmt of statements) {
      expect(stmt).not.toMatch(/\bgrant\b[\s\S]*?\ball functions\b/i);
      expect(stmt).not.toMatch(/\b(create|drop|alter)\s+(function|table|policy|trigger)\b/i);
      expect(stmt).not.toMatch(/\bdisable\s+row\s+level\s+security\b/i);
      expect(stmt).not.toMatch(/\bgrant\b[\s\S]*?\bto\s+[^;]*\bservice_role\b/i);
      expect(stmt).not.toMatch(/\bgrant\s+create\b/i);

      const schemaRevoke = stmt.match(
        /^revoke\s+(all|usage|create)\s+on\s+schema\s+public\s+from\s+(.+)$/i,
      );
      if (schemaRevoke && schemaRevoke[1] && schemaRevoke[2]) {
        const priv = schemaRevoke[1].toLowerCase();
        const roles = schemaRevoke[2].split(",").map((r) => r.trim().toLowerCase());
        for (const role of roles) {
          if (
            role === "public" ||
            role === "anon" ||
            role === "authenticated" ||
            role === "service_role"
          ) {
            if (priv === "all" || priv === "usage") {
              schemaAcl[role].usage = false;
            }
            if (priv === "all" || priv === "create") {
              schemaAcl[role].create = false;
            }
          }
        }
        continue;
      }

      const schemaGrant = stmt.match(
        /^grant\s+(usage|create)\s+on\s+schema\s+public\s+to\s+(.+)$/i,
      );
      if (schemaGrant && schemaGrant[1] && schemaGrant[2]) {
        const priv = schemaGrant[1].toLowerCase();
        expect(priv).toBe("usage");
        const roles = schemaGrant[2].split(",").map((r) => r.trim().toLowerCase());
        for (const role of roles) {
          expect(role).toBe("authenticated");
          schemaAcl.authenticated.usage = true;
        }
        continue;
      }

      const tblRevoke = stmt.match(
        /^revoke\s+all\s+on\s+(.+?)\s+from\s+(.+)$/i,
      );
      if (tblRevoke && tblRevoke[1] && tblRevoke[2] && !/\bfunction\b/i.test(stmt)) {
        const targets = tblRevoke[1]
          .split(",")
          .map((t) => t.trim().replace(/^public\./i, "").toLowerCase());
        const roles = tblRevoke[2].split(",").map((r) => r.trim().toLowerCase());
        for (const t of targets) {
          const entry = getTableEntry(t);
          for (const role of roles) {
            if (
              role === "public" ||
              role === "anon" ||
              role === "authenticated" ||
              role === "service_role"
            ) {
              entry[role].clear();
            }
          }
        }
        continue;
      }

      const tblGrant = stmt.match(
        /^grant\s+(.+?)\s+on\s+(.+?)\s+to\s+(.+)$/i,
      );
      if (tblGrant && tblGrant[1] && tblGrant[2] && tblGrant[3] && !/\bfunction\b/i.test(stmt)) {
        const privs = tblGrant[1]
          .split(",")
          .map((p) => p.trim().toLowerCase() as Priv);
        const targets = tblGrant[2]
          .split(",")
          .map((t) => t.trim().replace(/^public\./i, "").toLowerCase());
        const roles = tblGrant[3].split(",").map((r) => r.trim().toLowerCase());
        for (const t of targets) {
          const entry = getTableEntry(t);
          for (const role of roles) {
            expect(role).toBe("authenticated");
            for (const p of privs) {
              entry.authenticated.add(p);
            }
          }
        }
        continue;
      }

      const fnRevoke = stmt.match(
        /^revoke\s+(?:all|execute)\s+on\s+function\s+public\.([a-z0-9_]+\([^)]*\))\s+from\s+(.+)$/i,
      );
      if (fnRevoke && fnRevoke[1] && fnRevoke[2]) {
        const sig = fnRevoke[1];
        const entry = getFnEntry(sig);
        const roles = fnRevoke[2].split(",").map((r) => r.trim().toLowerCase());
        const wasPublicOnly = triggerFunctions.includes(
          sig as (typeof triggerFunctions)[number],
        );
        for (const role of roles) {
          if (role === "public") {
            entry.public = false;
            if (wasPublicOnly) {
              entry.anon = false;
              entry.authenticated = false;
              entry.service_role = false;
            }
          } else if (
            role === "anon" ||
            role === "authenticated" ||
            role === "service_role"
          ) {
            entry[role] = false;
          }
        }
        continue;
      }

      const fnGrant = stmt.match(
        /^grant\s+execute\s+on\s+function\s+public\.([a-z0-9_]+\([^)]*\))\s+to\s+(.+)$/i,
      );
      if (fnGrant && fnGrant[1] && fnGrant[2]) {
        const entry = getFnEntry(fnGrant[1]);
        const roles = fnGrant[2].split(",").map((r) => r.trim().toLowerCase());
        for (const role of roles) {
          expect(role).toBe("authenticated");
          entry.authenticated = true;
        }
        continue;
      }

      throw new Error(`Unexpected SQL statement in 000007: ${stmt}`);
    }

    // 1. Public schema ACL checks
    expect(schemaAcl).toEqual({
      public: { usage: false, create: false },
      anon: { usage: false, create: false },
      authenticated: { usage: true, create: false },
      service_role: { usage: false, create: false },
    });

    // 2. Table privilege checks (authenticated preserved, zero public/anon/service_role)
    for (const tbl of allTables) {
      const entry = getTableEntry(tbl);
      expect(Array.from(entry.public)).toEqual([]);
      expect(Array.from(entry.anon)).toEqual([]);
      expect(Array.from(entry.service_role)).toEqual([]);
      expect(Array.from(entry.authenticated).sort()).toEqual(
        [...expectedAuthPrivileges[tbl]].sort(),
      );
    }

    expect(getTableEntry("projects").authenticated.has("delete")).toBe(false);

    // 3. Trigger function privilege hygiene
    for (const sig of triggerFunctions) {
      expect(getFnEntry(sig)).toEqual({
        public: false,
        anon: false,
        authenticated: false,
        service_role: false,
      });
    }

    // 4. Client RPC & internal supersession helper checks
    for (const sig of clientRpcs) {
      expect(getFnEntry(sig)).toEqual({
        public: false,
        anon: false,
        authenticated: true,
        service_role: false,
      });
    }

    expect(getFnEntry("supersede_pending_requirements(uuid, uuid)")).toEqual({
      public: false,
      anon: false,
      authenticated: false,
      service_role: false,
    });

    // 5. RLS remains enabled on all 13 tables across migration sequence
    const combinedSql = migrationFiles.map(readMigration).join("\n");
    expect(combinedSql).not.toMatch(/disable\s+row\s+level\s+security/i);
    for (const tbl of allTables) {
      expect(combinedSql).toMatch(
        new RegExp(
          `alter\\s+table\\s+public\\.${tbl}\\s+enable\\s+row\\s+level\\s+security`,
          "i",
        ),
      );
    }
  });

  it("Phase 3.3.1 (000008): replaces pg_catalog.greatest/least with built-in expressions in active RPCs while preserving exact signatures, security, fencing, and ACLs", () => {
    const extractFullFunction = (sql: string, fnName: string): string => {
      const escaped = fnName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const match = sql.match(
        new RegExp(
          `create or replace function public\\.${escaped}\\([\\s\\S]*?\\$\\$[\\s\\S]*?\\$\\$;`,
          "i",
        ),
      );
      if (!match?.[0]) {
        throw new Error(`Could not extract full definition of public.${fnName}`);
      }
      return match[0];
    };

    const normalizeExprs = (fnSql: string): string =>
      fnSql
        .replace(/pg_catalog\.(least|greatest)\(/gi, "$1(")
        .replace(/\r\n/g, "\n");

    const rpcsSql = readMigration("20261207000005_transactional_rpcs.sql");
    const prevClaim = extractFullFunction(remediationSql, "claim_analysis_run");
    const fixedClaim = extractFullFunction(greatestLeastFixSql, "claim_analysis_run");
    const prevRenew = extractFullFunction(rpcsSql, "renew_analysis_run_lease");
    const fixedRenew = extractFullFunction(greatestLeastFixSql, "renew_analysis_run_lease");

    expect(fixedClaim).not.toMatch(/pg_catalog\.(greatest|least)\s*\(/i);
    expect(fixedRenew).not.toMatch(/pg_catalog\.(greatest|least)\s*\(/i);
    expect(fixedClaim).toMatch(/\bleast\(greatest\(coalesce\(p_lease_seconds,\s*300\),\s*30\),\s*1800\)/i);
    expect(fixedRenew).toMatch(/\bleast\(greatest\(coalesce\(p_extend_seconds,\s*120\),\s*30\),\s*1800\)/i);
    expect(fixedRenew).toMatch(/v_new_lease\s*:=\s*greatest\(coalesce\(v_run\.lease_expires_at,\s*v_now\),\s*v_now\)/i);

    // Exact preservation check: only pg_catalog.greatest/least prefix was removed
    expect(normalizeExprs(fixedClaim)).toBe(normalizeExprs(prevClaim));
    expect(normalizeExprs(fixedRenew)).toBe(normalizeExprs(prevRenew));

    // Security, ownership, and lock-ordering checks preserved
    for (const def of [fixedClaim, fixedRenew]) {
      expect(def).toMatch(/security definer/i);
      expect(def).toMatch(/set search_path = ''/i);
      expect(def).toMatch(/v_user_id uuid := auth\.uid\(\)/i);
      expect(def).toMatch(/for update/i);
    }

    // Forward-only constraint: 000008 contains no GRANTS/REVOKES/DROP/DDL side effects
    const strippedFix = greatestLeastFixSql
      .replace(/--.*$/gm, "")
      .replace(/\/\*[\s\S]*?\*\//g, "");
    expect(strippedFix).not.toMatch(/\b(grant|revoke|drop|alter|create table|create trigger|create policy)\b/i);

    // Compute final active function definitions across all chronological migrations
    const activeFunctions = new Map<string, string>();
    for (const file of migrationFiles) {
      const sql = readMigration(file);
      const matches = sql.matchAll(
        /create or replace function (public\.[a-z0-9_]+)\([\s\S]*?\$\$[\s\S]*?\$\$;/gi,
      );
      for (const m of matches) {
        if (m[1]) {
          activeFunctions.set(m[1].toLowerCase(), m[0]);
        }
      }
    }

    expect(activeFunctions.size).toBe(27);
    expect(activeFunctions.has("public.create_project_source")).toBe(true);
    expect(activeFunctions.has("public.update_project_source")).toBe(true);
    expect(activeFunctions.has("public.enforce_finalized_brief_immutability")).toBe(
      true,
    );
    expect(
      activeFunctions.has("public.generate_checklist_tasks_from_approved"),
    ).toBe(true);
    expect(
      activeFunctions.has("public.enforce_project_archived_immutability"),
    ).toBe(true);
    expect(
      activeFunctions.has("public.enforce_child_project_not_archived"),
    ).toBe(true);
    expect(
      activeFunctions.has("public.sync_clarification_question_on_response_insert"),
    ).toBe(true);
    for (const [fnName, activeSql] of activeFunctions.entries()) {
      expect(activeSql, `${fnName} still uses invalid pg_catalog.greatest/least`).not.toMatch(
        /pg_catalog\.(greatest|least)\s*\(/i,
      );
    }
  });

  it("P4.2.2 (000009): enforces secure project_sources RPCs, canonical lock order, schema qualification, limits, dedup, provenance immutability, and 000007 ACLs", () => {
    const extractFullFunction = (sql: string, fnName: string): string => {
      const escaped = fnName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const match = sql.match(
        new RegExp(
          `create or replace function public\\.${escaped}\\([\\s\\S]*?\\$\\$[\\s\\S]*?\\$\\$;`,
          "i",
        ),
      );
      if (!match?.[0]) {
        throw new Error(`Could not locate full definition of public.${fnName}`);
      }
      return match[0];
    };

    const createDef = extractFullFunction(sourceWriteRpcsSql, "create_project_source");
    const updateDef = extractFullFunction(sourceWriteRpcsSql, "update_project_source");
    const createBody = extractFunctionBody(sourceWriteRpcsSql, "create_project_source");
    const updateBody = extractFunctionBody(sourceWriteRpcsSql, "update_project_source");

    for (const [fnName, fullDef, body] of [
      ["create_project_source", createDef, createBody],
      ["update_project_source", updateDef, updateBody],
    ] as const) {
      expect(fullDef, `${fnName} must be SECURITY DEFINER`).toMatch(/security definer/i);
      expect(fullDef, `${fnName} must pin search_path = ''`).toMatch(/set search_path = ''/i);
      expect(body).toMatch(/v_user_id uuid := auth\.uid\(\)/i);
      expect(body).toMatch(/\[UNAUTHORIZED\]/);
      expect(body).toMatch(/\[VALIDATION_ERROR\]/);
      expect(body).toMatch(/\[NOT_FOUND\][\s\S]*using errcode = 'P0002'/i);
      expect(body).toMatch(/\[CONFLICT\]/);
      expect(body).toMatch(/\[UNPROCESSABLE_ENTITY\]/);
      expect(body).toMatch(/v_project\.status = 'archived'/i);

      // Every catalog function call under search_path = '' must be pg_catalog-qualified
      for (const catalogFn of [
        "btrim",
        "char_length",
        "md5",
        "count",
        "sum",
        "jsonb_build_object",
      ]) {
        const unqualifiedRegex = new RegExp(`(?<!pg_catalog\\.)\\b${catalogFn}\\s*\\(`, "i");
        expect(body, `${fnName} has unqualified ${catalogFn}()`).not.toMatch(unqualifiedRegex);
      }
    }

    // create_project_source: canonical projects lock -> dedup check -> limits -> insert
    const createProjectLockIdx = createBody.search(/from public\.projects p[^;]*?for update/i);
    const createDedupSelectIdx = createBody.search(/from public\.project_sources ps[\s\S]*?ps\.content_hash = v_content_hash/i);
    const createCountIdx = createBody.search(/if v_existing_count >= 10 then/i);
    const createCharsIdx = createBody.search(/if v_existing_chars \+ v_char_count > 180000 then/i);
    const createInsertIdx = createBody.search(/insert into public\.project_sources/i);

    expect(createProjectLockIdx).toBeGreaterThan(-1);
    expect(createDedupSelectIdx).toBeGreaterThan(createProjectLockIdx);
    expect(createCountIdx).toBeGreaterThan(createDedupSelectIdx);
    expect(createCharsIdx).toBeGreaterThan(createCountIdx);
    expect(createInsertIdx).toBeGreaterThan(createCharsIdx);
    expect(createBody).toMatch(/pg_catalog\.md5\(v_raw_text\)/i);
    expect(createBody).toMatch(/in \('transcript', 'document', 'email', 'note'\)/i);
    expect(createBody).toMatch(/not between 1 and 140/i);
    expect(createBody).toMatch(/v_char_count < 20 or v_char_count > 50000/i);
    expect(createBody).toMatch(/'replayed',\s*true[\s\S]*'replayed',\s*false/i);

    // update_project_source: canonical projects lock -> project_sources lock -> archived/provenance -> limits/collision -> update
    const updateProjectLockIdx = updateBody.search(/from public\.projects p[^;]*?for update/i);
    const updateSourceLockIdx = updateBody.search(/from public\.project_sources ps[^;]*?for update/i);
    const updateProvenanceIdx = updateBody.search(/from public\.analysis_run_sources ars/i);
    const updateEvidenceCheckIdx = updateBody.search(/from public\.requirement_evidence re/i);
    const updateOtherCharsIdx = updateBody.search(/ps\.id <> v_source\.id[\s\S]*?if v_other_chars \+ v_next_char_count > 180000/i);
    const updateStmtIdx = updateBody.search(/update public\.project_sources/i);

    expect(updateProjectLockIdx).toBeGreaterThan(-1);
    expect(updateSourceLockIdx).toBeGreaterThan(updateProjectLockIdx);
    expect(updateProvenanceIdx).toBeGreaterThan(updateSourceLockIdx);
    expect(updateEvidenceCheckIdx).toBeGreaterThan(updateProvenanceIdx);
    expect(updateOtherCharsIdx).toBeGreaterThan(updateEvidenceCheckIdx);
    expect(updateStmtIdx).toBeGreaterThan(updateOtherCharsIdx);
    expect(updateBody).toMatch(/p_source_type is null and p_source_label is null and p_raw_text is null/i);
    expect(updateBody).toMatch(/pg_catalog\.md5\(v_next_text\)/i);
    expect(updateBody).toMatch(/v_next_char_count < 20 or v_next_char_count > 50000/i);

    // Preserve 000007 ACLs: no direct table grants/DDL in 000009, postgres ownership, authenticated-only execute
    const stripped0009 = sourceWriteRpcsSql
      .replace(/--.*$/gm, "")
      .replace(/\/\*[\s\S]*?\*\//g, "");

    expect(stripped0009).not.toMatch(/\b(create table|create trigger|create policy|disable row level security)\b/i);
    expect(stripped0009).not.toMatch(/\b(?:grant|revoke)\b[^;]*?\bon\s+(?:table\s+)?public\.project_sources\b/i);
    expect(stripped0009).not.toMatch(/\bgrant\s+(?:execute|all)\b[^;]*?\bto\s+[^;]*\b(public|anon|service_role)\b/i);

    expect(stripped0009).toMatch(
      /alter function public\.create_project_source\(uuid, text, text, text\) owner to postgres;/i,
    );
    expect(stripped0009).toMatch(
      /alter function public\.update_project_source\(uuid, text, text, text\) owner to postgres;/i,
    );
    expect(stripped0009).toMatch(
      /revoke all on function public\.create_project_source\(uuid, text, text, text\) from public, anon, service_role;\s*grant execute on function public\.create_project_source\(uuid, text, text, text\) to authenticated;/i,
    );
    expect(stripped0009).toMatch(
      /revoke all on function public\.update_project_source\(uuid, text, text, text\) from public, anon, service_role;\s*grant execute on function public\.update_project_source\(uuid, text, text, text\) to authenticated;/i,
    );

    // P4.2.4: Canonical outer whitespace normalization parity with TypeScript & JS String.prototype.trim()
    for (const [fnName, body] of [
      ["create_project_source", createBody],
      ["update_project_source", updateBody],
    ] as const) {
      const trimConstMatch = body.match(/c_trim_chars\s+constant\s+text\s*:=\s*E'([^']*)';/);
      expect(trimConstMatch?.[1], `${fnName} must declare c_trim_chars`).toBeTruthy();

      const decodedSqlTrimChars = decodePgEscapeString(trimConstMatch![1]!);
      expect(decodedSqlTrimChars).toBe(CANONICAL_OUTER_WHITESPACE_CHARS);
      // Verify no unintended printable characters (e.g. from invalid \v escape in PostgreSQL E'...')
      expect(decodedSqlTrimChars.trim()).toBe("");

      // Zero 1-argument pg_catalog.btrim calls allowed in 000009; all calls must pass c_trim_chars
      const btrimCalls: string[] = [];
      let scanIdx = 0;
      while (scanIdx < body.length) {
        const hit = body.slice(scanIdx).search(/pg_catalog\.btrim\(/i);
        if (hit === -1) break;
        const callStart = scanIdx + hit;
        const openParen = callStart + "pg_catalog.btrim".length;
        let depth = 0;
        let inStr = false;
        let callEnd = openParen;
        for (let k = openParen; k < body.length; k++) {
          const ch = body[k];
          if (inStr) {
            if (ch === "'" && body[k + 1] === "'") {
              k++;
              continue;
            }
            if (ch === "'") inStr = false;
            continue;
          }
          if (ch === "'") {
            inStr = true;
            continue;
          }
          if (ch === "(") depth++;
          if (ch === ")") {
            depth--;
            if (depth === 0) {
              callEnd = k + 1;
              break;
            }
          }
        }
        btrimCalls.push(body.slice(callStart, callEnd));
        scanIdx = callEnd;
      }

      expect(btrimCalls.length).toBe(3);
      for (const callExpr of btrimCalls) {
        expect(callExpr, `${fnName} must pass c_trim_chars to pg_catalog.btrim()`).toMatch(
          /,\s*c_trim_chars\)$/,
        );
      }
    }

    // Verify canonical trimming executes BEFORE length checks and BEFORE md5 hashing
    expect(createBody.search(/v_raw_text\s*:=\s*pg_catalog\.btrim\(/i)).toBeLessThan(
      createBody.search(/pg_catalog\.md5\(v_raw_text\)/i),
    );
    expect(createBody.search(/v_raw_text\s*:=\s*pg_catalog\.btrim\(/i)).toBeLessThan(
      createBody.search(/v_char_count\s*:=\s*pg_catalog\.char_length\(v_raw_text\)/i),
    );
    expect(updateBody.search(/v_next_text\s*:=\s*pg_catalog\.btrim\(/i)).toBeLessThan(
      updateBody.search(/pg_catalog\.md5\(v_next_text\)/i),
    );
  });

  it("P4.8.1 (000010): enforces finalized brief immutability in both trigger and update_requirement_brief_section() RPC with strict ACLs", () => {
    const triggerBody = extractFunctionBody(
      finalizedBriefImmutabilitySql,
      "enforce_finalized_brief_immutability",
    );
    expect(triggerBody).toMatch(/if\s+old\.status\s*=\s*'finalized'\s+then/i);
    expect(triggerBody).toMatch(/\[CONFLICT\]/);

    const updateRpcMatch = finalizedBriefImmutabilitySql.match(
      /create or replace function public\.update_requirement_brief_section\([\s\S]*?\$\$[\s\S]*?\$\$;/i,
    );
    expect(updateRpcMatch?.[0]).toBeTruthy();
    expect(updateRpcMatch![0]).toMatch(/security definer/i);
    expect(updateRpcMatch![0]).toMatch(/set search_path = ''/i);

    const updateRpcBody = extractFunctionBody(
      finalizedBriefImmutabilitySql,
      "update_requirement_brief_section",
    );
    expect(updateRpcBody).toMatch(/v_user_id uuid := auth\.uid\(\)/i);
    expect(updateRpcBody).toMatch(/\[UNAUTHORIZED\]/);
    expect(updateRpcBody).toMatch(/\[VALIDATION_ERROR\]/);
    expect(updateRpcBody).toMatch(/\[NOT_FOUND\][\s\S]*using errcode = 'P0002'/i);
    expect(updateRpcBody).toMatch(/v_project\.status = 'archived'/i);
    expect(updateRpcBody).toMatch(/if\s+v_brief\.status\s*=\s*'finalized'\s+then/i);
    expect(updateRpcBody).toMatch(/\[CONFLICT\]/);

    const projLockIdx = updateRpcBody.search(/from public\.projects p[^;]*?for update/i);
    const briefLockIdx = updateRpcBody.search(/from public\.requirement_briefs rb[^;]*?for update/i);
    expect(projLockIdx).toBeGreaterThan(-1);
    expect(briefLockIdx).toBeGreaterThan(projLockIdx);

    for (const catalogFn of [
      "btrim",
      "char_length",
      "jsonb_array_elements",
      "jsonb_agg",
      "jsonb_build_object",
    ]) {
      const unqualified = new RegExp(`(?<!pg_catalog\\.)\\b${catalogFn}\\s*\\(`, "i");
      expect(updateRpcBody).not.toMatch(unqualified);
    }

    const stripped0010 = finalizedBriefImmutabilitySql
      .replace(/--.*$/gm, "")
      .replace(/\/\*[\s\S]*?\*\//g, "");

    expect(stripped0010).toMatch(
      /create trigger trg_requirement_briefs_finalized_immutable\s+before update on public\.requirement_briefs\s+for each row execute function public\.enforce_finalized_brief_immutability\(\);/i,
    );
    expect(stripped0010).toMatch(
      /alter function public\.enforce_finalized_brief_immutability\(\) owner to postgres;/i,
    );
    expect(stripped0010).toMatch(
      /revoke all on function public\.enforce_finalized_brief_immutability\(\) from public, anon, authenticated, service_role;/i,
    );
    expect(stripped0010).toMatch(
      /alter function public\.update_requirement_brief_section\(uuid, text, text, text, text\) owner to postgres;/i,
    );
    expect(stripped0010).toMatch(
      /revoke all on function public\.update_requirement_brief_section\(uuid, text, text, text, text\) from public, anon, service_role;\s*grant execute on function public\.update_requirement_brief_section\(uuid, text, text, text, text\) to authenticated;/i,
    );
    expect(stripped0010).not.toMatch(
      /\bgrant\b[^;]*?\bto\s+[^;]*\b(public|anon|service_role)\b/i,
    );
    expect(stripped0010).not.toMatch(
      /\bgrant\b[^;]*?\bon\s+(?:table\s+)?public\.requirement_briefs\b/i,
    );
  });

  it("P4.9 (000011): adds creation_mode provenance, partial unique generated index, and atomic approved-only generate_checklist_tasks_from_approved() RPC with strict ACLs", () => {
    const stripped0011 = checklistGenSql
      .replace(/--.*$/gm, "")
      .replace(/\/\*[\s\S]*?\*\//g, "");

    expect(stripped0011).toMatch(
      /alter table public\.checklist_tasks\s+add column if not exists creation_mode text not null default 'manual'\s+check \(creation_mode in \('manual', 'generated'\)\);/i,
    );
    expect(stripped0011).toMatch(
      /create unique index if not exists uq_checklist_tasks_generated_per_requirement\s+on public\.checklist_tasks\(project_id, requirement_id\)\s+where creation_mode = 'generated';/i,
    );

    const genRpcMatch = checklistGenSql.match(
      /create or replace function public\.generate_checklist_tasks_from_approved\([\s\S]*?\$\$[\s\S]*?\$\$;/i,
    );
    expect(genRpcMatch?.[0]).toBeTruthy();
    expect(genRpcMatch![0]).toMatch(/security definer/i);
    expect(genRpcMatch![0]).toMatch(/set search_path = ''/i);

    const genRpcBody = extractFunctionBody(
      checklistGenSql,
      "generate_checklist_tasks_from_approved",
    );
    expect(genRpcBody).toMatch(/v_user_id uuid := auth\.uid\(\)/i);
    expect(genRpcBody).toMatch(/\[UNAUTHORIZED\]/);
    expect(genRpcBody).toMatch(/\[VALIDATION_ERROR\]/);
    expect(genRpcBody).toMatch(/from public\.projects p[\s\S]*for update/i);
    expect(genRpcBody).toMatch(/\[NOT_FOUND\][\s\S]*using errcode = 'P0002'/i);
    expect(genRpcBody).toMatch(/v_project\.status = 'archived'/i);
    expect(genRpcBody).toMatch(/\[CONFLICT\]/);
    expect(genRpcBody).toMatch(/if\s+v_eligible_count = 0\s+then[\s\S]*\[UNPROCESSABLE_ENTITY\]/i);
    expect(genRpcBody).toMatch(/r\.approval_status = 'approved'/i);
    expect(genRpcBody).toMatch(
      /on conflict \(project_id, requirement_id\)\s+where creation_mode = 'generated'\s+do nothing/i,
    );

    for (const catalogFn of [
      "count",
      "left",
      "btrim",
      "array_agg",
      "array_length",
      "jsonb_build_object",
    ]) {
      const unqualified = new RegExp(`(?<!pg_catalog\\.)\\b${catalogFn}\\s*\\(`, "i");
      expect(genRpcBody).not.toMatch(unqualified);
    }

    expect(stripped0011).toMatch(
      /alter function public\.generate_checklist_tasks_from_approved\(uuid\) owner to postgres;/i,
    );
    expect(stripped0011).toMatch(
      /revoke all on function public\.generate_checklist_tasks_from_approved\(uuid\) from public, anon, service_role;\s*grant execute on function public\.generate_checklist_tasks_from_approved\(uuid\) to authenticated;/i,
    );
    expect(stripped0011).not.toMatch(
      /\bgrant\b[^;]*?\bto\s+[^;]*\b(public|anon|service_role)\b/i,
    );
    expect(stripped0011).not.toMatch(
      /\bgrant\b[^;]*?\bon\s+(?:table\s+)?public\.checklist_tasks\b/i,
    );
  });

  it("000012: enforces 0-100 scale constraints, archival triggers, atomic readiness demotion, parent-first locks, and archived RPC guards", () => {
    const stripped0012 = hardeningAndScaleSql
      .replace(/--.*$/gm, "")
      .replace(/\/\*[\s\S]*?\*\//g, "");

    // 1. 0-100 scale migration on requirements & checklist_tasks
    expect(stripped0012).toMatch(/alter column scope_impact type numeric\(5, 2\)/i);
    expect(stripped0012).toMatch(/alter column weighted_importance_score type numeric\(5, 2\)/i);
    expect(stripped0012).toMatch(/alter column importance_score type numeric\(5, 2\)/i);
    for (const checkName of [
      "chk_requirements_scope_impact_range",
      "chk_requirements_time_cost_impact_range",
      "chk_requirements_dependency_impact_range",
      "chk_requirements_urgency_range",
      "chk_requirements_weighted_importance_score_range",
      "chk_checklist_tasks_importance_score_range",
    ]) {
      expect(stripped0012).toContain(checkName);
    }

    // 2. Archival immutability & clarification sync triggers
    expect(stripped0012).toMatch(/create trigger trg_projects_archived_immutable/i);
    expect(stripped0012).toMatch(/create trigger trg_missing_info_project_not_archived/i);
    expect(stripped0012).toMatch(/create trigger trg_missing_info_links_project_not_archived/i);
    expect(stripped0012).toMatch(/create trigger trg_clarification_questions_project_not_archived/i);
    expect(stripped0012).toMatch(/create trigger trg_clarification_responses_project_not_archived/i);
    expect(stripped0012).toMatch(/create trigger trg_checklist_tasks_project_not_archived/i);
    expect(stripped0012).toMatch(/create trigger trg_clarification_responses_sync_question/i);

    for (const triggerFn of [
      "enforce_project_archived_immutability",
      "enforce_child_project_not_archived",
      "sync_clarification_question_on_response_insert",
    ]) {
      expect(stripped0012).toMatch(
        new RegExp(
          `revoke all on function public\\.${triggerFn}\\(\\) from public, anon, authenticated, service_role;`,
          "i",
        ),
      );
    }

    // 3. All 6 remediated RPCs enforce archived-project [CONFLICT], canonical parent-first lock order, and security hygiene
    const readinessBody = extractFunctionBody(
      hardeningAndScaleSql,
      "record_readiness_assessment",
    );
    expect(readinessBody).toMatch(/v_project\.status = 'archived'[\s\S]*\[CONFLICT\]/i);
    expect(readinessBody).toMatch(
      /when status = 'ready' and not coalesce\(p_is_brief_ready, false\) then 'in_review'/i,
    );

    const briefBody = extractFunctionBody(
      hardeningAndScaleSql,
      "create_requirement_brief_version",
    );
    expect(briefBody).toMatch(/v_project\.status = 'archived'[\s\S]*\[CONFLICT\]/i);
    expect(briefBody).toMatch(/unresolvedMissingInfoIds/i);

    for (const reqRpc of [
      "review_requirement_approval",
      "update_requirement_details",
      "add_client_instruction_evidence",
    ]) {
      const body = extractFunctionBody(hardeningAndScaleSql, reqRpc);
      const projLockIdx = body.search(/select p\.\*\s+into v_project\s+from public\.projects p[\s\S]*?for update/i);
      const reqLockIdx = body.search(/select r\.\*\s+into v_req\s+from public\.requirements r[\s\S]*?for update/i);
      expect(projLockIdx).toBeGreaterThan(-1);
      expect(reqLockIdx).toBeGreaterThan(projLockIdx);
      expect(body).toMatch(/v_project\.status = 'archived'[\s\S]*\[CONFLICT\]/i);
    }

    const clarReviewBody = extractFunctionBody(
      hardeningAndScaleSql,
      "review_clarification_response_atomic",
    );
    const clarProjLockIdx = clarReviewBody.search(/select p\.\*\s+into v_project\s+from public\.projects p[\s\S]*?for update/i);
    const clarRespLockIdx = clarReviewBody.search(/select cr\.\*\s+into v_response\s+from public\.clarification_responses cr[\s\S]*?for update/i);
    expect(clarProjLockIdx).toBeGreaterThan(-1);
    expect(clarRespLockIdx).toBeGreaterThan(clarProjLockIdx);
    expect(clarReviewBody).toMatch(/v_project\.status = 'archived'[\s\S]*\[CONFLICT\]/i);

    // 4. Zero service_role / anon / public grants
    expect(stripped0012).not.toMatch(
      /\bgrant\b[^;]*?\bto\s+[^;]*\b(public|anon|service_role)\b/i,
    );
  });
});
