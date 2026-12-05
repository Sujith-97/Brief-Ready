import { expect, test } from "@playwright/test";

test.describe("BriefReady application shell", () => {
  test("navigates primary workspace routes and renders realistic empty states", async ({
    page,
  }) => {
    await page.goto("/dashboard");
    await expect(
      page.getByRole("heading", { level: 1, name: "Dashboard" }),
    ).toBeVisible();
    await expect(page.getByText("No projects stored yet")).toBeVisible();

    await page.getByRole("link", { name: "Projects", exact: true }).click();
    await expect(page).toHaveURL(/\/projects$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Projects" }),
    ).toBeVisible();

    await page
      .getByRole("link", { name: "New Project", exact: true })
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

    await page.getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(
      page.getByRole("heading", { level: 1, name: "Settings" }),
    ).toBeVisible();
  });

  test("renders auth pages and dynamic project workspace tabs", async ({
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

    await page.getByRole("button", { name: "Requirements & Gaps" }).click();
    await expect(
      page.getByText("No requirements extracted for this project"),
    ).toBeVisible();

    await page.getByRole("button", { name: "Readiness" }).click();
    await expect(page.getByText("Readiness Not Assessed")).toBeVisible();
  });
});
