import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";

function loadLocalEnv(): Record<string, string> {
  const result: Record<string, string> = {};
  const envPath = path.resolve(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return result;

  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIndex = trimmed.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    let value = trimmed.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (value && !value.startsWith("your-")) {
      result[key] = value;
    }
  }
  return result;
}

function resolveEnv(key: string, fileEnv: Record<string, string>): string | null {
  const val = process.env[key]?.trim() || fileEnv[key]?.trim() || "";
  if (!val || val.startsWith("your-")) return null;
  return val;
}

const fileEnv = loadLocalEnv();
const supabaseUrl = resolveEnv("NEXT_PUBLIC_SUPABASE_URL", fileEnv);
const supabaseAnonKey = resolveEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", fileEnv);
const supabaseServiceKey = resolveEnv("SUPABASE_SERVICE_ROLE_KEY", fileEnv);
const geminiApiKey = resolveEnv("GEMINI_API_KEY", fileEnv);

const HAS_LIVE_ENV = Boolean(
  supabaseUrl && supabaseAnonKey && supabaseServiceKey && geminiApiKey,
);

async function signInViaUi(page: Page, email: string, password: string) {
  await page.goto("/login");
  await expect(
    page.getByRole("heading", { level: 1, name: "Sign in to BriefReady" }),
  ).toBeVisible();
  await page.locator("#auth-email").fill(email);
  await page.locator("#auth-password").fill(password);
  await page.getByRole("button", { name: "Sign In" }).click();
  await expect(page).toHaveURL(/\/projects$/, { timeout: 45_000 });
}

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    dims.scrollWidth,
    `Horizontal overflow detected on ${label}: scrollWidth=${dims.scrollWidth} innerWidth=${dims.innerWidth}`,
  ).toBeLessThanOrEqual(dims.innerWidth + 2);
}

function cleanupEphemeralTestUsers(emailPrefix: string) {
  if (!emailPrefix.startsWith("p411_e2e_")) {
    throw new Error("Refusing cleanup for non-p411_e2e prefix.");
  }
  const safePrefix = emailPrefix.replace(/[^a-zA-Z0-9_]/g, "");
  const cleanupSql = `
    do $$
    declare
      v_user_ids uuid[];
    begin
      select array_agg(id)
      into v_user_ids
      from auth.users
      where email like '${safePrefix}%@example.test';

      if v_user_ids is null or array_length(v_user_ids, 1) is null then
        return;
      end if;

      delete from public.requirement_evidence where owner_id = any(v_user_ids);
      delete from public.clarification_responses where owner_id = any(v_user_ids);
      delete from public.clarification_questions where owner_id = any(v_user_ids);
      delete from public.missing_information_requirements where owner_id = any(v_user_ids);
      delete from public.missing_information where owner_id = any(v_user_ids);
      delete from public.checklist_tasks where owner_id = any(v_user_ids);
      delete from public.requirement_briefs where owner_id = any(v_user_ids);
      delete from public.readiness_assessments where owner_id = any(v_user_ids);
      delete from public.requirements where owner_id = any(v_user_ids);
      delete from public.analysis_run_sources where owner_id = any(v_user_ids);
      delete from public.analysis_runs where owner_id = any(v_user_ids);
      delete from public.project_sources where owner_id = any(v_user_ids);
      delete from public.projects where owner_id = any(v_user_ids);
      delete from auth.users where id = any(v_user_ids);
    end;
    $$;
  `;

  execFileSync(
    "npx",
    [
      "supabase",
      "db",
      "query",
      "--remote=ubgompdlvsubvhatafao",
      "--yes",
      cleanupSql,
    ],
    {
      stdio: "pipe",
      timeout: 30_000,
    },
  );
}

test.describe("BriefReady full MVP end-to-end workflows (W1-W10)", () => {
  test("W1-W10 complete live developer journey across Supabase Cloud, Gemini AI, responsive UI, security & archival", async ({
    browser,
  }) => {
    test.skip(
      !HAS_LIVE_ENV,
      "Live Supabase Cloud and Gemini credentials are required for live W1-W10 E2E execution.",
    );
    test.setTimeout(360_000);

    const runTag = `p411_e2e_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const ownerEmail = `${runTag}_owner@example.test`;
    const otherEmail = `${runTag}_other@example.test`;
    const testPassword = `Br!efR3ady#${Math.random().toString(36).slice(2, 10)}Aa9`;

    const adminAuth = createClient(supabaseUrl!, supabaseServiceKey!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const ownerCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const otherCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const ownerPage = await ownerCtx.newPage();
    const otherPage = await otherCtx.newPage();

    try {
      const createUserWithRetry = async (email: string) => {
        let result = await adminAuth.auth.admin.createUser({
          email,
          password: testPassword,
          email_confirm: true,
        });
        if (result.error) {
          await new Promise((r) => setTimeout(r, 1_500));
          result = await adminAuth.auth.admin.createUser({
            email,
            password: testPassword,
            email_confirm: true,
          });
        }
        return result;
      };

      const u1 = await createUserWithRetry(ownerEmail);
      const u2 = await createUserWithRetry(otherEmail);
      expect(u1.error).toBeNull();
      expect(u2.error).toBeNull();
      const ownerId = u1.data.user!.id;

      // Sign in both isolated users cleanly through /login UI
      await signInViaUi(ownerPage, ownerEmail, testPassword);
      await signInViaUi(otherPage, otherEmail, testPassword);

      // W1: Create project via UI, persist across reload, verify dashboard, verify cross-user isolation
      await ownerPage.goto("/projects/new");
      await expect(
        ownerPage.getByRole("heading", { level: 1, name: "New Project" }),
      ).toBeVisible();

      const projectName = `Acme Dispatch Portal ${runTag}`;
      await ownerPage.locator("#project-name").fill(projectName);
      await ownerPage.locator("#client-name").fill("Acme Freight Logistics");
      await ownerPage
        .locator("#project-summary")
        .fill(
          "Enterprise freight manifest dispatch portal with role approvals and audit logs.",
        );
      await ownerPage
        .locator("#raw-input")
        .fill(
          "Initial notes: freight dispatch portal for regional supervisors.",
        );
      await ownerPage.getByRole("button", { name: "Create Project" }).click();

      await expect(ownerPage).toHaveURL(/\/projects\/[0-9a-f-]{36}$/, {
        timeout: 45_000,
      });
      const projectUrl = ownerPage.url();
      const projectId = projectUrl.split("/").pop()!;

      await expect(
        ownerPage.getByRole("heading", { name: projectName }),
      ).toBeVisible();
      await ownerPage.reload();
      await expect(
        ownerPage.getByRole("heading", { name: projectName }),
      ).toBeVisible();

      // Verify Dashboard reflects live created project
      await ownerPage.goto("/dashboard");
      await expect(ownerPage.getByText(projectName)).toBeVisible();
      await ownerPage.goto(projectUrl);
      await expect(
        ownerPage.getByRole("heading", { name: projectName }),
      ).toBeVisible();

      // Verify userB cannot view or mutate userA's project
      const otherApiGet = await otherPage.request.get(
        `/api/projects/${projectId}`,
      );
      expect(otherApiGet.status()).toBe(404);
      await otherPage.goto(projectUrl);
      await expect(
        otherPage.getByText(
          "Project was not found or belongs to another workspace account.",
        ),
      ).toBeVisible();

      // W10 Unauthenticated check cleanly via fresh context
      const anonCtx = await browser.newContext();
      const anonPage = await anonCtx.newPage();
      const anonRes = await anonPage.request.get(
        `/api/projects/${projectId}`,
      );
      expect(anonRes.status()).toBe(401);
      await anonCtx.close();

      // W2: Add multiple sources, view details, edit, test duplicate replay, test char limit validation, check cross-user privacy
      const source1Label = "Kickoff Call Spec";
      const source1Text =
        "1. Only authenticated regional dispatchers may approve manifests above $25,000, and every approval must write an immutable audit log entry.\n2. Drivers must receive automated SMS status alerts when manifests change.\nNote: Exact daily SMS provider budget and failover timeout are still undecided.";
      const source2Label = "Security Note";
      const source2Text =
        "All administrator sessions must enforce single sign-on login and role-based access control across dispatch regions.";

      await ownerPage.locator("#source-type").selectOption("document");
      await ownerPage.locator("#source-label").fill(source1Label);
      await ownerPage.locator("#source-raw-text").fill(source1Text);
      await ownerPage.getByRole("button", { name: "Add Source" }).click();
      await expect(
        ownerPage.getByText("Client instruction source saved."),
      ).toBeVisible({ timeout: 15_000 });
      await expect(ownerPage.getByText(source1Label)).toBeVisible();

      // Duplicate submission test -> replays without duplicating
      await ownerPage.locator("#source-type").selectOption("document");
      await ownerPage.locator("#source-label").fill(source1Label);
      await ownerPage.locator("#source-raw-text").fill(source1Text);
      await ownerPage.getByRole("button", { name: "Add Source" }).click();
      await expect(
        ownerPage.getByText(
          /Matching client instruction source already exists/i,
        ),
      ).toBeVisible({ timeout: 15_000 });

      // Add second editable source and test edit + short-text error check
      await ownerPage.locator("#source-type").selectOption("note");
      await ownerPage.locator("#source-label").fill("Initial Note Draft");
      await ownerPage.locator("#source-raw-text").fill("Too short");
      await ownerPage.getByRole("button", { name: "Add Source" }).click();
      await expect(
        ownerPage.getByText(/Provide at least 20 characters/i),
      ).toBeVisible();

      await ownerPage.locator("#source-label").fill(source2Label);
      await ownerPage.locator("#source-raw-text").fill(source2Text);
      await ownerPage.getByRole("button", { name: "Add Source" }).click();
      await expect(ownerPage.getByText(source2Label)).toBeVisible({
        timeout: 15_000,
      });

      // Edit source #2 before analysis
      const editButtons = ownerPage.getByRole("button", { name: "Edit" });
      await editButtons.first().click();
      const updatedSource2Text = `${source2Text} Audit logs retain records for 1 year.`;
      await ownerPage
        .locator('[id^="edit-source-text-"]')
        .fill(updatedSource2Text);
      await ownerPage.getByRole("button", { name: "Save Changes" }).click();
      await expect(
        ownerPage.getByText(/Audit logs retain records for 1 year\./),
      ).toBeVisible({ timeout: 15_000 });

      // Cross-user source privacy check
      expect(
        (await otherPage.request.get(`/api/projects/${projectId}/sources`)).status(),
      ).toBe(404);

      // Check API validation bounds (malformed UUID, missing Idempotency-Key, oversized body > 256 KiB)
      expect(
        (await ownerPage.request.get("/api/projects/not-a-uuid")).status(),
      ).toBe(400);
      expect(
        (
          await ownerPage.request.post("/api/analysis", {
            data: { projectId, sourceText: source1Text },
          })
        ).status(),
      ).toBe(400);
      expect(
        (
          await ownerPage.request.post("/api/projects", {
            data: {
              name: "Oversized",
              summary: "x".repeat(270_000),
            },
          })
        ).status(),
      ).toBe(413);

      // W3: Controlled LIVE Gemini AI analysis against saved sources + replay check
      const listSourcesRes = await ownerPage.request.get(
        `/api/projects/${projectId}/sources`,
      );
      expect(listSourcesRes.status()).toBe(200);
      const listSourcesJson = (await listSourcesRes.json()) as {
        data: { sources: Array<{ id: string; sourceLabel: string }> };
      };
      expect(listSourcesJson.data.sources.length).toBe(2);

      // Execute single controlled Gemini call via UI button ("Analyze Saved Sources (2)"), allowing at most one clean retry if stochastic live Gemini grounding trips 502
      const triggerUiAnalysis = async () => {
        const resPromise = ownerPage.waitForResponse(
          (res) =>
            res.url().includes("/api/analysis") &&
            res.request().method() === "POST",
          { timeout: 120_000 },
        );
        await ownerPage
          .getByRole("button", { name: /Analyze Saved Sources \(2\)/ })
          .click();
        return resPromise;
      };

      let analysisResponse = await triggerUiAnalysis();
      if (analysisResponse.status() === 502) {
        await expect(
          ownerPage.getByRole("button", { name: /Analyze Saved Sources \(2\)/ }),
        ).toBeEnabled({ timeout: 10_000 });
        analysisResponse = await triggerUiAnalysis();
      }
      expect(analysisResponse.status()).toBe(200);
      const sentHeaders = analysisResponse.request().headers();
      const sentIdemKey = sentHeaders["idempotency-key"];
      expect(sentIdemKey).toBeTruthy();

      const analysisJson = (await analysisResponse.json()) as {
        ok: boolean;
        data: {
          outcome: string;
          persisted: { requirementIds: string[] };
          requirements: Array<{
            id: string;
            code: string;
            title: string;
            evidence: Array<{ sourceLabel: string }>;
          }>;
        };
        meta: { replayed: boolean };
      };
      expect(analysisJson.ok).toBe(true);
      expect(analysisJson.data.outcome).toBe("completed");
      expect(analysisJson.meta.replayed).toBe(false);
      expect(analysisJson.data.requirements.length).toBeGreaterThanOrEqual(2);
      // Evidence cites real source labels
      expect(
        analysisJson.data.requirements.every((r) =>
          r.evidence.some(
            (e) =>
              e.sourceLabel === source1Label || e.sourceLabel === source2Label,
          ),
        ),
      ).toBe(true);

      await expect(ownerPage.getByText(/Analysis completed:/i)).toBeVisible({
        timeout: 15_000,
      });

      // Replay with exact same Idempotency-Key + saved source payload -> must NOT duplicate rows or call Gemini
      const replayAnalysisRes = await ownerPage.request.post("/api/analysis", {
        headers: {
          "Idempotency-Key": sentIdemKey!,
        },
        data: {
          projectId,
          sourceIds: listSourcesJson.data.sources.map((s) => s.id),
          reanalysisMode: "append",
        },
      });
      expect(replayAnalysisRes.status()).toBe(200);
      const replayAnalysisJson = (await replayAnalysisRes.json()) as {
        data: { persisted: { requirementIds: string[] } };
        meta: { replayed: boolean };
      };
      expect(replayAnalysisJson.meta.replayed).toBe(true);
      expect(replayAnalysisJson.data.persisted.requirementIds).toEqual(
        analysisJson.data.persisted.requirementIds,
      );

      // Analyzed sources are now provenance-immutable (cannot edit -> 409 CONFLICT)
      const immutablePatchRes = await ownerPage.request.patch(
        `/api/projects/${projectId}/sources`,
        {
          data: {
            sourceId: listSourcesJson.data.sources[0]!.id,
            sourceLabel: "Attempted Post-Analysis Rename",
          },
        },
      );
      expect(immutablePatchRes.status()).toBe(409);

      // W4: Requirements & Gaps tab — approve, reject, request revision, edit details (approved -> pending reset)
      await ownerPage.getByRole("button", { name: /Requirements & Gaps/ }).click();
      await assertNoHorizontalOverflow(ownerPage, "Requirements tab (desktop)");

      const reqGetRes = await ownerPage.request.get(
        `/api/requirements?projectId=${projectId}`,
      );
      const reqGetJson = (await reqGetRes.json()) as {
        data: {
          requirements: Array<{
            id: string;
            code: string;
            title: string;
            description: string;
          }>;
          missingInformation: Array<{
            id: string;
            title: string;
            status: string;
          }>;
        };
      };
      const reqList = reqGetJson.data.requirements;
      expect(reqList.length).toBeGreaterThanOrEqual(2);
      const primaryReq = reqList[0]!;
      const secondaryReq = reqList[1]!;

      // Approve first requirement via UI button inside primaryReq's RequirementCard
      const primaryCard = ownerPage
        .locator(".bg-card")
        .filter({ hasText: primaryReq.code })
        .filter({
          has: ownerPage.getByRole("button", { name: "Approve", exact: true }),
        })
        .first();
      await expect(primaryCard).toBeVisible({ timeout: 15_000 });
      await primaryCard.getByRole("button", { name: "Approve", exact: true }).click();
      await expect(ownerPage.getByText("Approved Scope: 1")).toBeVisible({
        timeout: 15_000,
      });

      // Reject second requirement via UI
      const secondaryCard = ownerPage
        .locator(".bg-card")
        .filter({ hasText: secondaryReq.code })
        .filter({
          has: ownerPage.getByRole("button", { name: "Reject", exact: true }),
        })
        .first();
      await expect(secondaryCard).toBeVisible({ timeout: 15_000 });
      await secondaryCard.getByRole("button", { name: "Reject", exact: true }).click();
      await expect(ownerPage.getByText(/Rejected \(Excluded\): 1/)).toBeVisible({
        timeout: 15_000,
      });

      // Request revision on third if Gemini extracted >= 3, then reject any remaining non-primary requirements so clean single-req scope enters brief/readiness
      if (reqList.length >= 3) {
        const thirdReq = reqList[2]!;
        const thirdCard = ownerPage
          .locator(".bg-card")
          .filter({ hasText: thirdReq.code })
          .filter({
            has: ownerPage.getByRole("button", {
              name: "Request Revision",
              exact: true,
            }),
          })
          .first();
        await expect(thirdCard).toBeVisible({ timeout: 15_000 });
        await thirdCard
          .getByRole("button", { name: "Request Revision", exact: true })
          .click();
        await expect(ownerPage.getByText("Needs Revision: 1")).toBeVisible({
          timeout: 15_000,
        });
        await thirdCard.getByRole("button", { name: "Reject", exact: true }).click();
        await expect(
          ownerPage.getByText(/Rejected \(Excluded\): 2/),
        ).toBeVisible({ timeout: 15_000 });
      }
      for (const extraReq of reqList.slice(3)) {
        const extraRes = await ownerPage.request.patch("/api/requirements", {
          data: {
            action: "review",
            requirementId: extraReq.id,
            approvalStatus: "rejected",
          },
        });
        expect(extraRes.status()).toBe(200);
      }

      // Edit primary approved requirement via UI -> verify reset approved -> pending -> re-approve
      await expect(
        ownerPage.getByText("Approved Project Scope (1)"),
      ).toBeVisible();
      const approvedPrimaryCard = ownerPage
        .locator(".bg-card")
        .filter({ hasText: primaryReq.code })
        .filter({
          has: ownerPage.getByRole("button", { name: "Edit", exact: true }),
        })
        .first();
      await expect(approvedPrimaryCard).toBeVisible({ timeout: 15_000 });
      await approvedPrimaryCard
        .getByRole("button", { name: "Edit", exact: true })
        .click();
      await ownerPage
        .locator(`#req-title-${primaryReq.id}`)
        .fill(`${primaryReq.title} (Reviewed)`);
      await ownerPage.getByRole("button", { name: "Save Edits" }).click();
      await expect(ownerPage.getByText("Approved Scope: 0")).toBeVisible({
        timeout: 15_000,
      });

      // Re-approve primary requirement cleanly via API + UI Refresh
      const reApproveRes = await ownerPage.request.patch("/api/requirements", {
        data: {
          action: "review",
          requirementId: primaryReq.id,
          approvalStatus: "approved",
          reviewerNotes: "Verified after edit",
        },
      });
      expect(reApproveRes.status()).toBe(200);
      await ownerPage
        .getByRole("button", { name: "Refresh", exact: true })
        .first()
        .click();
      await expect(ownerPage.getByText("Approved Scope: 1")).toBeVisible({
        timeout: 15_000,
      });

      // W5: Clarifications tab — create question, mark sent, record response, accept with explicit req link
      await ownerPage.getByRole("button", { name: /Clarifications/ }).click();
      await assertNoHorizontalOverflow(ownerPage, "Clarifications tab (desktop)");

      await ownerPage
        .getByRole("button", { name: "New Clarification Question" })
        .click();
      const clarQuestionText =
        "Which daily SMS gateway budget cap should apply?";
      await ownerPage
        .locator("#composer-question-text")
        .fill(clarQuestionText);
      await ownerPage
        .locator("#composer-context")
        .fill("Clarifies alert fallback limits for dispatcher workflow.");
      await ownerPage.locator("#composer-recipient-role").fill("Operations Lead");
      await ownerPage
        .getByRole("button", { name: "Save Clarification Draft" })
        .click();
      await expect(ownerPage.getByText(clarQuestionText)).toBeVisible({
        timeout: 15_000,
      });

      const clarCard = ownerPage
        .locator(".bg-card")
        .filter({ hasText: clarQuestionText })
        .first();
      await expect(clarCard).toBeVisible({ timeout: 15_000 });

      // Mark question sent, record client response -> pending_review -> approve with explicit requirement target
      await expect(
        clarCard.getByRole("button", { name: "Mark Sent Externally" }),
      ).toBeVisible({ timeout: 15_000 });
      await clarCard
        .getByRole("button", { name: "Mark Sent Externally" })
        .click();
      await expect(
        ownerPage.getByText(/Clarification question marked as sent externally/i),
      ).toBeVisible({ timeout: 15_000 });

      await expect(
        clarCard.getByRole("button", { name: "Record Client Response" }),
      ).toBeVisible({ timeout: 15_000 });
      await clarCard
        .getByRole("button", { name: "Record Client Response" })
        .click();
      await clarCard
        .locator('[id^="responder-name-"]')
        .fill("VP Operations");
      await clarCard
        .locator('[id^="response-text-"]')
        .fill("Cap SMS alerts at 5,000 messages/day with email fallback.");
      await clarCard
        .getByRole("button", { name: "Submit for Developer Review" })
        .click();
      await expect(
        ownerPage.getByText(/Client response recorded in pending_review/i),
      ).toBeVisible({ timeout: 15_000 });

      // Explicitly check primary approved requirement as evidence target and Accept Response
      const targetCheckbox = clarCard
        .locator("label")
        .filter({ hasText: primaryReq.code })
        .locator('input[type="checkbox"]')
        .first();
      await expect(targetCheckbox).toBeVisible({ timeout: 15_000 });
      await targetCheckbox.check();
      await expect(
        clarCard.getByRole("button", { name: "Accept Response" }),
      ).toBeVisible({ timeout: 15_000 });
      await clarCard
        .getByRole("button", { name: "Accept Response" })
        .click();
      await expect(
        ownerPage.getByText(/Clarification response accepted/i),
      ).toBeVisible({ timeout: 15_000 });

      // Resolve any open AI-extracted missing information items via API so downstream W6/W9 blocker gate can pass
      const postClarReqs = (await (
        await ownerPage.request.get(`/api/requirements?projectId=${projectId}`)
      ).json()) as {
        data: {
          missingInformation: Array<{ id: string; status: string }>;
          requirements: Array<{ id: string; evidence: Array<{ sourceType: string }> }>;
        };
      };
      // Verify clarification evidence attached ONLY to selected requirement
      const updatedPrimary = postClarReqs.data.requirements.find(
        (r) => r.id === primaryReq.id,
      )!;
      const updatedSecondary = postClarReqs.data.requirements.find(
        (r) => r.id === secondaryReq.id,
      )!;
      expect(
        updatedPrimary.evidence.some((e) => e.sourceType === "clarification"),
      ).toBe(true);
      expect(
        updatedSecondary.evidence.some((e) => e.sourceType === "clarification"),
      ).toBe(false);

      for (const gap of postClarReqs.data.missingInformation) {
        if (gap.status === "open" || gap.status === "clarification_requested") {
          const resolveGapRes = await ownerPage.request.patch(
            "/api/clarifications",
            {
              data: {
                action: "update_missing_info",
                missingInfoId: gap.id,
                status: "resolved",
                resolutionNote: "Settled during E2E clarification pass.",
              },
            },
          );
          expect(resolveGapRes.status()).toBe(200);
        }
      }

      // W6: Brief Generation, Editing, Regeneration Guard, Finalize & DB RPC Immutability
      await ownerPage.getByRole("button", { name: /^Brief/ }).click();
      await assertNoHorizontalOverflow(ownerPage, "Brief tab (desktop)");

      await ownerPage
        .getByRole("button", { name: "Generate Project Brief" })
        .click();
      await expect(ownerPage.getByText(/Generated project brief version v1/i)).toBeVisible({
        timeout: 15_000,
      });

      // Rejected requirement must NOT appear in brief approved sections
      await expect(
        ownerPage.getByText(new RegExp(secondaryReq.code)),
      ).not.toBeVisible();

      // Edit first section and verify persistence across reload
      await ownerPage.getByRole("button", { name: "Edit", exact: true }).first().click();
      const editedBriefContent = `Edited overview summary (${runTag}) approved for handoff.`;
      await ownerPage
        .locator('[id^="brief-content-"]')
        .first()
        .fill(editedBriefContent);
      await ownerPage.getByRole("button", { name: "Save", exact: true }).click();
      await expect(
        ownerPage.getByText(/Saved section changes/i),
      ).toBeVisible({ timeout: 15_000 });
      await expect(ownerPage.getByText(editedBriefContent)).toBeVisible({
        timeout: 15_000,
      });

      await ownerPage.reload();
      await ownerPage.getByRole("button", { name: /^Brief/ }).click();
      await expect(ownerPage.getByText(editedBriefContent)).toBeVisible({
        timeout: 15_000,
      });

      // Attempt regeneration WITHOUT confirmation -> 409 CONFLICT
      const blockedRegenRes = await ownerPage.request.post("/api/brief", {
        data: { projectId },
      });
      expect(blockedRegenRes.status()).toBe(409);

      // Finalize brief v1 via UI
      await ownerPage
        .getByRole("button", { name: "Finalize Brief Version" })
        .click();
      await expect(
        ownerPage.getByText(/Brief v1 finalized and locked against edits/i),
      ).toBeVisible({ timeout: 15_000 });

      // Verify finalized brief immutability through BOTH /api/brief PATCH and direct Supabase RPC
      const briefGetJson = (await (
        await ownerPage.request.get(`/api/brief?projectId=${projectId}`)
      ).json()) as {
        data: { brief: { id: string; sections: Array<{ id: string }> } };
      };
      const v1BriefId = briefGetJson.data.brief.id;
      const v1SectionId = briefGetJson.data.brief.sections[0]!.id;

      const patchFinalizedRes = await ownerPage.request.patch("/api/brief", {
        data: {
          briefId: v1BriefId,
          sectionId: v1SectionId,
          content: "Illegal overwrite attempt",
        },
      });
      expect(patchFinalizedRes.status()).toBe(409);

      // Direct Supabase SSR / REST RPC call bypassing Next route using owner's session
      const ownerSupabase = createClient(supabaseUrl!, supabaseAnonKey!, {
        auth: { autoRefreshToken: false, persistSession: false },
      });
      await ownerSupabase.auth.signInWithPassword({
        email: ownerEmail,
        password: testPassword,
      });
      const directRpcRes = await ownerSupabase.rpc(
        "update_requirement_brief_section",
        {
          p_brief_id: v1BriefId,
          p_section_id: v1SectionId,
          p_title: null,
          p_content: "Direct RPC tamper",
          p_status: "draft",
        },
      );
      expect(directRpcRes.error?.message).toMatch(/\[CONFLICT\]/);

      // Regenerate WITH explicit confirmation -> creates v2 while v1 stays finalized
      await ownerPage.getByRole("button", { name: "Regenerate Brief" }).click();
      await ownerPage
        .getByRole("button", { name: /Confirm & Generate Version \d+/ })
        .click();
      await expect(
        ownerPage.getByText(/Generated project brief version v2/i),
      ).toBeVisible({ timeout: 15_000 });

      // Finalize v2 so readiness passes cleanly in W8/W9
      await ownerPage
        .getByRole("button", { name: "Finalize Brief Version" })
        .click();
      await expect(
        ownerPage.getByText(/Brief v2 finalized and locked against edits/i),
      ).toBeVisible({ timeout: 15_000 });

      // W7: Checklist Generation, Manual Task, Edit, Status Progression, Delete & Stale Warning
      await ownerPage.getByRole("button", { name: /^Checklist/ }).click();
      await assertNoHorizontalOverflow(ownerPage, "Checklist tab (desktop)");

      await ownerPage.getByRole("button", { name: "Generate Tasks" }).first().click();
      await ownerPage
        .getByRole("button", { name: "Confirm & Generate Tasks" })
        .click();
      await expect(
        ownerPage.getByText(/Generated 1 checklist task\(s\)/i),
      ).toBeVisible({ timeout: 15_000 });
      await expect(ownerPage.getByText("Generated", { exact: true }).first()).toBeVisible();

      // Re-run generation -> zero duplicates
      await ownerPage.getByRole("button", { name: "Generate Tasks" }).first().click();
      await ownerPage
        .getByRole("button", { name: "Confirm & Generate Tasks" })
        .click();
      await expect(
        ownerPage.getByText(/already have generated tasks/i),
      ).toBeVisible({ timeout: 15_000 });

      // Create manual task
      await ownerPage.getByRole("button", { name: "New Manual Task" }).first().click();
      await ownerPage
        .locator("#manual-task-title")
        .fill("Write Playwright audit verification");
      await ownerPage.locator("#manual-task-assignee").fill("Sujith");
      await ownerPage.locator("#manual-task-due").fill("2026-12-28");
      await ownerPage.getByRole("button", { name: "Create Task" }).click();
      await expect(ownerPage.getByText("Developer-Created").first()).toBeVisible({
        timeout: 15_000,
      });

      // Edit manual task + progress status + delete manual task
      await ownerPage
        .getByLabel("Status for Write Playwright audit verification")
        .selectOption("done");
      await expect(
        ownerPage.getByText(/moved to done/i),
      ).toBeVisible({ timeout: 15_000 });

      // Delete the manual task via its Delete -> Confirm Delete flow
      const manualTaskCard = ownerPage
        .locator(".bg-card")
        .filter({
          has: ownerPage.getByLabel(
            "Status for Write Playwright audit verification",
          ),
        })
        .first();
      await expect(manualTaskCard).toBeVisible({ timeout: 15_000 });
      await expect(
        manualTaskCard.getByRole("button", { name: "Delete", exact: true }),
      ).toBeVisible({ timeout: 15_000 });
      await manualTaskCard
        .getByRole("button", { name: "Delete", exact: true })
        .click();
      await expect(
        manualTaskCard.getByRole("button", { name: "Confirm Delete", exact: true }),
      ).toBeVisible({ timeout: 15_000 });
      await manualTaskCard
        .getByRole("button", { name: "Confirm Delete", exact: true })
        .click();
      await expect(
        ownerPage.getByText("Checklist task deleted."),
      ).toBeVisible({ timeout: 15_000 });

      // Temporarily reset primary requirement via edit -> verify task persists with stale warning -> re-approve
      await ownerPage.request.patch("/api/requirements", {
        data: {
          action: "edit_details",
          requirementId: primaryReq.id,
          title: `${primaryReq.title} (Temp Pending)`,
        },
      });
      await ownerPage
        .getByRole("button", { name: "Refresh", exact: true })
        .first()
        .click();
      await expect(
        ownerPage.getByText(/Originating requirement was reset to pending review/i),
      ).toBeVisible({ timeout: 15_000 });

      // W8 & W9: Readiness Assessment, Staleness, Blocked Ready Rejection, Clear Blockers, Promote Ready & Archive
      await ownerPage.getByRole("button", { name: /^Readiness/ }).click();
      await assertNoHorizontalOverflow(ownerPage, "Readiness tab (desktop)");

      // Mobile layout overflow check on 375x812 viewport
      await ownerPage.setViewportSize({ width: 375, height: 812 });
      await assertNoHorizontalOverflow(ownerPage, "Readiness tab (mobile 375px)");
      await ownerPage.setViewportSize({ width: 1280, height: 800 });

      // Currently not_ready because primaryReq was reset to pending -> persist blocked assessment
      await ownerPage
        .getByRole("button", { name: "Recalculate Assessment" })
        .first()
        .click();
      await expect(
        ownerPage.getByText(/Saved readiness snapshot \(not ready, \d+%\)/i),
      ).toBeVisible({ timeout: 15_000 });

      // Attempting to mark project 'ready' while blockers remain MUST return 422 UNPROCESSABLE_ENTITY
      const blockedReadyRes = await ownerPage.request.patch(
        `/api/projects/${projectId}`,
        { data: { status: "ready" } },
      );
      expect(blockedReadyRes.status()).toBe(422);

      // Re-approve primaryReq -> reload so UI detects stale snapshot against newer req approval timestamp
      await ownerPage.request.patch("/api/requirements", {
        data: {
          action: "review",
          requirementId: primaryReq.id,
          approvalStatus: "approved",
        },
      });
      await ownerPage.reload();

      await ownerPage
        .getByRole("button", { name: "Readiness (Stale)" })
        .click();
      await expect(
        ownerPage.getByText(/Saved readiness assessment is stale/i),
      ).toBeVisible({ timeout: 15_000 });

      // Regenerate brief v3 & finalize if brief stale, or check readiness blockers
      const checkReadinessJson = (await (
        await ownerPage.request.get(`/api/readiness?projectId=${projectId}`)
      ).json()) as {
        data: { assessment: { isBriefReady: boolean; blockers: Array<{ code: string }> } };
      };
      if (!checkReadinessJson.data.assessment.isBriefReady) {
        // Regenerate brief once & finalize cleanly if stale/needed
        const briefV3Res = await ownerPage.request.post("/api/brief", {
          data: { projectId, confirmRegenerate: true },
        });
        expect(briefV3Res.status()).toBe(201);
        const briefV3 = (await briefV3Res.json()) as {
          data: { brief: { id: string; sections: Array<{ id: string }> } };
        };
        await ownerPage.request.patch("/api/brief", {
          data: {
            briefId: briefV3.data.brief.id,
            sectionId: briefV3.data.brief.sections[0]!.id,
            status: "finalized",
          },
        });
      }

      // Recalculate -> Brief Ready
      await ownerPage
        .getByRole("button", { name: "Recalculate Assessment" })
        .first()
        .click();
      await expect(
        ownerPage.getByText(/Saved readiness snapshot \(ready, \d+%\)/i),
      ).toBeVisible({ timeout: 15_000 });

      // Cross-user readiness check -> 404
      expect(
        (await otherPage.request.get(`/api/readiness?projectId=${projectId}`)).status(),
      ).toBe(404);
      expect(
        (
          await otherPage.request.post("/api/readiness", {
            data: { projectId },
          })
        ).status(),
      ).toBe(404);

      // Mark Project Brief Ready explicitly via UI button
      await ownerPage
        .getByRole("button", { name: "Mark Project Brief Ready" })
        .click();
      await expect(
        ownerPage.getByText("Project lifecycle status updated to Brief Ready."),
      ).toBeVisible({ timeout: 15_000 });

      // Verify reopening to Review and re-marking Ready
      await ownerPage
        .getByRole("button", { name: "Return to In Review" })
        .click();
      await expect(
        ownerPage.getByText("Project returned to In Review lifecycle status."),
      ).toBeVisible({ timeout: 15_000 });
      await ownerPage
        .getByRole("button", { name: "Mark Project Brief Ready" })
        .click();
      await expect(
        ownerPage.getByText("Project lifecycle status updated to Brief Ready."),
      ).toBeVisible({ timeout: 15_000 });

      // Verify regression: introduce a blocker -> POST /api/readiness demotes ready -> in_review
      await ownerPage.request.patch("/api/requirements", {
        data: {
          action: "edit_details",
          requirementId: primaryReq.id,
          title: `${primaryReq.title} (Regressed Scope)`,
        },
      });
      const regressRes = await ownerPage.request.post("/api/readiness", {
        data: { projectId },
      });
      expect(regressRes.status()).toBe(200);
      const regressJson = (await regressRes.json()) as {
        data: { project: { status: string } };
      };
      expect(regressJson.data.project.status).toBe("in_review");

      // W9 Archival & W10 Archived-project mutation blocks + Secret Bundle check
      await ownerPage.getByRole("button", { name: "Overview & Input" }).click();
      await ownerPage.getByRole("button", { name: "Archive Project" }).click();
      await expect(
        ownerPage.getByText("This project is archived and read-only."),
      ).toBeVisible({ timeout: 15_000 });

      await ownerPage.reload();
      await expect(
        ownerPage.getByText("This project is archived and read-only."),
      ).toBeVisible({ timeout: 15_000 });

      expect(
        (
          await ownerPage.request.post("/api/readiness", {
            data: { projectId },
          })
        ).status(),
      ).toBe(409);
      expect(
        (
          await ownerPage.request.patch(`/api/projects/${projectId}`, {
            data: { status: "draft" },
          })
        ).status(),
      ).toBe(409);
      expect(
        (
          await ownerPage.request.post(`/api/projects/${projectId}/sources`, {
            data: {
              sourceType: "note",
              sourceLabel: "Blocked Note",
              rawText: "This note must be blocked because the project is archived.",
            },
          })
        ).status(),
      ).toBe(409);

      // W10 Settings & bundle zero-secret leak check
      await ownerPage.goto("/settings");
      const settingsHtml = await ownerPage.content();
      expect(settingsHtml).not.toContain(supabaseServiceKey!);
      expect(settingsHtml).not.toContain(geminiApiKey!);

      // Verify ownership test identity cleanup target is non-empty
      expect(ownerId).toMatch(/^[0-9a-f-]{36}$/);
    } finally {
      try {
        await ownerCtx.close();
      } catch {
        // Ignore context close timeout on aborted runs so DB cleanup still executes
      }
      try {
        await otherCtx.close();
      } catch {
        // Ignore context close timeout on aborted runs so DB cleanup still executes
      }
      try {
        cleanupEphemeralTestUsers(runTag);
      } catch (cleanupErr) {
        console.error("Failed to cleanup P4.11 E2E test records:", cleanupErr);
      }
    }
  });

  test("W10 handles upstream Gemini timeouts, invalid AI outputs, DB outages, and RPC conflicts gracefully in browser UI", async ({
    page,
  }) => {
    const mockProjId = "11111111-1111-4111-8111-111111111111";

    await page.route(`**/api/projects/${mockProjId}`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          data: {
            project: {
              id: mockProjId,
              name: "Resilience Test Workspace",
              clientName: "Test Co",
              summary: "Failure injection workspace",
              rawInputText: "",
              status: "in_review",
              readinessScore: 50,
              createdAt: "2026-12-07T10:00:00.000Z",
              updatedAt: "2026-12-07T10:00:00.000Z",
            },
            sources: [],
          },
          meta: { timestamp: "2026-12-07T10:00:00.000Z" },
        }),
      });
    });

    for (const emptyEndpoint of [
      "**/api/requirements?*",
      "**/api/clarifications?*",
      "**/api/tasks?*",
    ]) {
      await page.route(emptyEndpoint, async (route) => {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ok: true,
            data: {
              requirements: [],
              missingInformation: [],
              clarifications: [],
              tasks: [],
            },
            meta: { timestamp: "2026-12-07T10:00:00.000Z" },
          }),
        });
      });
    }

    await page.route("**/api/brief?*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          ok: true,
          data: { brief: null, versionCount: 0, versions: [], freshness: null },
          meta: { timestamp: "2026-12-07T10:00:00.000Z" },
        }),
      });
    });

    await page.route("**/api/readiness?*", async (route) => {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          ok: false,
          error: {
            code: "SERVICE_UNAVAILABLE",
            message: "The database service is temporarily unavailable.",
          },
          meta: { timestamp: "2026-12-07T10:00:00.000Z" },
        }),
      });
    });

    await page.goto(`/projects/${mockProjId}`);
    await expect(
      page.getByRole("heading", { name: "Resilience Test Workspace" }),
    ).toBeVisible();

    // Inject Gemini 504 GATEWAY_TIMEOUT cleanly
    let callCount = 0;
    await page.route("**/api/analysis", async (route) => {
      callCount += 1;
      if (callCount === 1) {
        await route.fulfill({
          status: 504,
          contentType: "application/json",
          body: JSON.stringify({
            ok: false,
            error: {
              code: "GATEWAY_TIMEOUT",
              message: "AI analysis request timed out. Please retry.",
            },
            meta: { timestamp: "2026-12-07T10:00:00.000Z" },
          }),
        });
        return;
      }
      if (callCount === 2) {
        await route.fulfill({
          status: 502,
          contentType: "application/json",
          body: JSON.stringify({
            ok: false,
            error: {
              code: "AI_INVALID_OUTPUT",
              message: "AI analysis returned invalid structured output.",
            },
            meta: { timestamp: "2026-12-07T10:00:00.000Z" },
          }),
        });
        return;
      }
      await route.fulfill({
        status: 409,
        contentType: "application/json",
        body: JSON.stringify({
          ok: false,
          error: {
            code: "CONFLICT",
            message: "Idempotency-Key conflict on concurrent claim.",
          },
          meta: { timestamp: "2026-12-07T10:00:00.000Z" },
        }),
      });
    });

    const inputArea = page.getByPlaceholder(
      /Paste at least 20 characters of raw project notes/i,
    );
    await inputArea.fill(
      "Client requires OAuth2 login and role audit trails across workspaces.",
    );

    const runBtn = page.getByRole("button", { name: "Run Requirement Analysis" });
    await runBtn.click();
    await expect(
      page.getByText("AI analysis request timed out. Please retry."),
    ).toBeVisible();

    await runBtn.click();
    await expect(
      page.getByText("AI analysis returned invalid structured output."),
    ).toBeVisible();

    await runBtn.click();
    await expect(
      page.getByText("Idempotency-Key conflict on concurrent claim."),
    ).toBeVisible();
  });
});
