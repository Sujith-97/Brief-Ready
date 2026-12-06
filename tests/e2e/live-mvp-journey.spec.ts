import { expect, test } from "@playwright/test";

function hasLiveE2EConfig(): boolean {
  const enabled = process.env.PLAYWRIGHT_LIVE_E2E === "true";
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  return Boolean(
    enabled &&
      supabaseUrl &&
      !supabaseUrl.startsWith("your-") &&
      anonKey &&
      !anonKey.startsWith("your-") &&
      geminiKey &&
      !geminiKey.startsWith("your-"),
  );
}

test.describe("BriefReady live MVP journey (requires Supabase Cloud + Gemini + wired UI)", () => {
  test.skip(
    !hasLiveE2EConfig(),
    "Live E2E journey requires PLAYWRIGHT_LIVE_E2E=true with real Supabase Cloud & Gemini env vars and integrated backend/UI modules.",
  );

  test("completes full MVP workflow from auth through readiness inspection", async ({
    page,
  }) => {
    const email = process.env.E2E_TEST_EMAIL ?? "qa-synthetic@example.com";
    const password = process.env.E2E_TEST_PASSWORD ?? "SyntheticPass123!";

    // 1. Log in
    await page.goto("/login");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign In" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);

    // 2. Create project
    await page.goto("/projects/new");
    await page.getByLabel("Project Name").fill("[SYNTHETIC] Live E2E Portal");
    await page
      .getByLabel("Client / Stakeholder (Optional)")
      .fill("Synthetic E2E Client");
    await page
      .getByLabel("Discovery Notes / Client Brief")
      .fill(
        "The portal must support email/password login and Admin/Viewer roles. Exclude native mobile apps. Payment gateway provider is still TBD.",
      );
    await page.getByRole("button", { name: "Create Project" }).click();

    // 3. Enter instructions & analyze
    await expect(page).toHaveURL(/\/projects\/[0-9a-f-]+$/i);
    await page.getByRole("button", { name: /Analyze/i }).click();

    // 4. Inspect evidence & Confirmed / Unclear / Missing
    await page.getByRole("button", { name: "Requirements & Gaps" }).click();
    await expect(page.getByText(/AI Confirmed/i).first()).toBeVisible();
    await expect(page.getByText(/Pending Developer Review/i).first()).toBeVisible();
    await expect(page.getByText(/Source Evidence/i).first()).toBeVisible();

    // 5. Developer review / approval
    await page.getByRole("button", { name: "Approve" }).first().click();
    await expect(page.getByText(/Developer Approved/i).first()).toBeVisible();

    // 6. Clarification response & developer review
    await page.getByRole("button", { name: "Clarifications" }).click();
    await page
      .getByRole("button", { name: "Record Stakeholder Response" })
      .first()
      .click();
    await page
      .getByPlaceholder(/Record stakeholder answer/i)
      .fill("Use Stripe for MVP payments.");
    await page
      .getByRole("button", { name: "Submit for Developer Review" })
      .click();
    await expect(page.getByText(/pending review/i).first()).toBeVisible();
    await page
      .getByRole("button", { name: "Accept After Review" })
      .first()
      .click();

    // 7. Edit brief (including To be confirmed)
    await page.getByRole("button", { name: "Brief" }).click();
    await page.getByRole("button", { name: "Edit" }).first().click();
    await page.getByRole("button", { name: "Save" }).first().click();

    // 8. Create & update linked checklist task
    await page.getByRole("button", { name: "Checklist" }).click();
    await page.getByRole("combobox").first().selectOption("done");

    // 9. Inspect explainable readiness
    await page.getByRole("button", { name: "Readiness" }).click();
    await expect(page.getByText("Explainable Reasons")).toBeVisible();
  });
});
