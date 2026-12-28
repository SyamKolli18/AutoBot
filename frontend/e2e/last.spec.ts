import { expect, test } from "@playwright/test";

test("emergency stop, sign-out everywhere and a protected dashboard", async ({ page }) => {
  await page.goto("/automations");
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  await page.getByLabel("Email address").fill("owner@example.com");
  await page.getByLabel("Password").fill("definitely-wrong");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByLabel("Password").fill(process.env.E2E_PASSWORD!);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Automations", level: 1 })).toBeVisible();

  await page.getByRole("button", { name: "Emergency stop" }).click();
  await page.getByRole("button", { name: "Stop everything" }).click();
  await expect(page.getByText("The emergency stop is on.")).toBeVisible();
  await page.getByRole("button", { name: "Resume automation" }).click();
  await expect(page.getByText("The emergency stop is on.")).toBeHidden();

  await page.goto("/settings");
  await page.getByRole("button", { name: "Your account" }).click();
  await expect(page.getByText("This device")).toBeVisible();
  await page.getByRole("button", { name: "Sign out everywhere" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Sign out everywhere" }).click();
  await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  expect((await page.request.get("/api/accounts")).status()).toBe(401);
});
