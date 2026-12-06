import { expect, test } from "@playwright/test";

test.describe("BriefReady SaaS shell & dashboard", () => {
  test("renders redesigned dashboard and navigates primary workspace routes", async ({
    page,
  }) => {
    await page.goto("/dashboard");
    await expect(
      page.getByRole("heading", { level: 1, name: /Good|Welcome to BriefReady/ }),
    ).toBeVisible();
    await expect(page.getByText("Project Readiness Overview")).toBeVisible();
    await expect(page.getByText("Recent Projects")).toBeVisible();
    await expect(page.getByText("AI Insights & Attention")).toBeVisible();

    await page.getByRole("link", { name: "Projects", exact: true }).click();
    await expect(page).toHaveURL(/\/projects$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Projects" }),
    ).toBeVisible();

    await page
      .getByRole("link", { name: "Active Projects", exact: true })
      .click();
    await expect(page).toHaveURL(/\/projects\?view=active$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Projects" }),
    ).toBeVisible();
    await expect(
      page.getByRole("textbox", { name: "Search projects by name" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Grid view" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "List view" }),
    ).toBeVisible();

    await page
      .getByRole("link", { name: "Create New Project", exact: true })
      .first()
      .click();
    await expect(page).toHaveURL(/\/projects\/new$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "New Project" }),
    ).toBeVisible();

    await page.getByRole("link", { name: "Clarifications" }).click();
    await expect(page).toHaveURL(/\/clarifications$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Clarifications" }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Account menu" }).click();
    await page.getByRole("menuitem", { name: "Account Settings" }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Account Settings" }),
    ).toBeVisible();
  });

  test("renders auth pages and preserves dynamic project workspace tabs", async ({
    page,
  }) => {
    await page.goto("/login");
    await expect(
      page.getByRole("heading", { level: 1, name: "Sign in to BriefReady" }),
    ).toBeVisible();

    await page.goto("/signup");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: "Create your BriefReady account",
      }),
    ).toBeVisible();

    await page.goto("/projects/00000000-0000-0000-0000-000000000000");
    await expect(
      page.getByRole("heading", { level: 1, name: "Project Workspace" }),
    ).toBeVisible();

    await page
      .getByRole("navigation", { name: "Project workspace modules" })
      .getByRole("button", { name: "Requirements" })
      .click();
    await expect(
      page.getByText("No requirements extracted for this project"),
    ).toBeVisible();

    await page
      .getByRole("navigation", { name: "Project workspace modules" })
      .getByRole("button", { name: "Clarifications" })
      .click();
    await expect(
      page.getByText("No clarification questions yet"),
    ).toBeVisible();

    await page
      .getByRole("navigation", { name: "Project workspace modules" })
      .getByRole("button", { name: "Project Brief" })
      .click();
    await expect(
      page.getByRole("heading", { level: 2, name: "Project Brief" }),
    ).toBeVisible();

    await page
      .getByRole("navigation", { name: "Project workspace modules" })
      .getByRole("button", { name: "Checklist" })
      .click();
    await expect(
      page.getByText("No checklist tasks created yet"),
    ).toBeVisible();

    await page
      .getByRole("navigation", { name: "Project workspace modules" })
      .getByRole("button", { name: "Readiness" })
      .click();
    await expect(page.getByText("Readiness Not Assessed")).toBeVisible();
  });
});
