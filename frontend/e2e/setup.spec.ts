import { expect, test } from "@playwright/test";

test("creates the owner once and signs in", async ({ page }, info) => {
  await page.goto("/");
  await page.getByLabel("Setup token").fill("wrong-token");
  await page.getByLabel("Your name").fill("Test Owner");
  await page.getByLabel("Email address").fill("owner@example.com");
  await page.getByLabel("Password", { exact: true }).fill(process.env.E2E_PASSWORD!);
  await page.getByLabel("Repeat password").fill(process.env.E2E_PASSWORD!);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await page.getByLabel("Setup token").fill(process.env.E2E_SETUP_TOKEN!);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByRole("heading", { name: /Welcome back/ })).toBeVisible();
  await expect(page.getByText("Try it before you connect Instagram")).toBeVisible();
  await page.getByRole("button", { name: "Simulation", exact: true }).click();
  await expect(page.getByText("SIMULATION MODE")).toBeVisible();
  await page.context().storageState({ path: `e2e/.auth/${info.project.name}.json` });
  const again = await page.request.post("/api/auth/setup", { data: { setup_token: process.env.E2E_SETUP_TOKEN, email: "x@example.com", display_name: "X", password: "another-password-1" } });
  expect(again.status()).toBeGreaterThanOrEqual(400);
});
