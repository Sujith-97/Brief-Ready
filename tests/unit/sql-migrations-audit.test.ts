import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const MIGRATIONS_DIR = join(process.cwd(), "supabase", "migrations");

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

    // Compute final active function definitions across all 9 chronological migrations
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

    expect(activeFunctions.size).toBe(20);
    for (const [fnName, activeSql] of activeFunctions.entries()) {
      expect(activeSql, `${fnName} still uses invalid pg_catalog.greatest/least`).not.toMatch(
        /pg_catalog\.(greatest|least)\s*\(/i,
      );
    }
  });
});
