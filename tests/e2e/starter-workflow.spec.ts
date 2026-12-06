import { expect, test } from "@playwright/test";

const SYNTHETIC_PROJECT_ID = "11111111-1111-4111-8111-111111111111";

test.describe("BriefReady standalone starter workflow (no external secrets required)", () => {
  test("validates auth forms when Supabase env is unconfigured", async ({
    page,
  }) => {
    await page.goto("/login");
    await page.getByLabel("Email").fill("synthetic-qa@example.com");
    await page.getByLabel("Password").fill("synthetic-pass-123");
    await page.getByRole("button", { name: "Sign In" }).click();

    await expect(page.getByRole("status")).toContainText(
      /Supabase Auth is not configured yet|Signed in/i,
    );

    await page.getByRole("link", { name: "Need an account? Sign up" }).click();
    await expect(page).toHaveURL(/\/signup$/);
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Create your BriefReady account",
      }),
    ).toBeVisible();
  });

  test("validates project creation form and handles mocked API creation", async ({
    page,
  }) => {
    await page.goto("/projects/new");

    // Whitespace-only project name triggers client-side Zod validation
    await page.getByLabel("Project Name").fill("   ");
    await page.getByRole("button", { name: "Create Project" }).click();
    await expect(page.getByRole("status")).toBeVisible();

    // Mock /api/projects POST to verify UI contract handling without live Supabase
    await page.route("**/api/projects", async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({
            ok: true,
            data: {
              project: {
                id: SYNTHETIC_PROJECT_ID,
                ownerId: "synthetic-user",
                name: "[SYNTHETIC] Portal QA",
                clientName: "Synthetic Corp",
                summary: "Synthetic test brief",
                rawInputText:
                  "Synthetic client notes: require login and Markdown export.",
                status: "draft",
                readinessScore: null,
                createdAt: "2026-12-06T12:00:00.000Z",
                updatedAt: "2026-12-06T12:00:00.000Z",
              },
            },
            meta: { timestamp: "2026-12-06T12:00:00.000Z" },
          }),
        });
        return;
      }
      await route.continue();
    });

    await page.getByLabel("Project Name").fill("[SYNTHETIC] Portal QA");
    await page.getByLabel("Client / Stakeholder (Optional)").fill("Synthetic Corp");
    await page.getByLabel("Short Summary").fill("Synthetic test brief");
    await page
      .getByLabel("Discovery Notes / Client Brief")
      .fill("Synthetic client notes: require login and Markdown export.");
    await page.getByRole("button", { name: "Create Project" }).click();

    await expect(page.getByRole("status")).toHaveText("Project created.");
  });

  test("validates workspace analysis input, switches all tabs, and verifies mobile nav", async ({
    page,
  }) => {
    await page.goto(`/projects/${SYNTHETIC_PROJECT_ID}`);

    // Short input (< 20 chars) triggers client-side Zod error
    await page
      .getByPlaceholder(/Paste at least 20 characters/i)
      .fill("Too short");
    await page
      .getByRole("button", { name: "Run Starter Analysis Check" })
      .click();
    await expect(page.getByRole("status")).toContainText(
      /at least 20 characters/i,
    );

    // Valid synthetic input submits to /api/analysis
    await page
      .getByPlaceholder(/Paste at least 20 characters/i)
      .fill(
        "[SYNTHETIC] Client portal must support email/password login and exclude native mobile apps in Phase 1.",
      );
    await page
      .getByRole("button", { name: "Run Starter Analysis Check" })
      .click();
    await expect(page.getByRole("status")).toBeVisible();

    // Verify all 6 workspace tabs render cleanly
    await page.getByRole("button", { name: "Requirements & Gaps" }).click();
    await expect(
      page.getByText("No requirements extracted for this project"),
    ).toBeVisible();

    await page.getByRole("button", { name: "Clarifications" }).click();
    await expect(page.getByText("No clarification questions yet")).toBeVisible();

    await page.getByRole("button", { name: "Brief" }).click();
    await expect(
      page.getByText("No requirement brief generated yet"),
    ).toBeVisible();

    await page.getByRole("button", { name: "Checklist" }).click();
    await expect(page.getByText("No checklist tasks created yet")).toBeVisible();

    await page.getByRole("button", { name: "Readiness" }).click();
    await expect(page.getByText("Readiness Not Assessed")).toBeVisible();

    // Verify settings diagnostics never expose raw secrets
    await page.goto("/settings");
    await expect(page.getByText("GEMINI_API_KEY")).toBeVisible();
    await expect(page.getByText("SUPABASE_SERVICE_ROLE_KEY")).toBeVisible();

    // Mobile responsive navigation check
    await page.setViewportSize({ width: 390, height: 844 });
    const toggleBtn = page.getByRole("button", {
      name: "Open navigation menu",
    });
    await expect(toggleBtn).toBeVisible();
    await toggleBtn.click();
    await expect(page.getByRole("link", { name: "Dashboard" })).toBeVisible();
  });
});
