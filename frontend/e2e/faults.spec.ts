import { expect, test } from "@playwright/test";
import { automation, person } from "./helpers";

// The simulated Instagram has one fault switch, so these run one after another, on their own server state.
test.describe.configure({ mode: "serial" });

test("keeps the resource locked when Instagram cannot confirm the follow", async ({ page }) => {
  const a = await automation(page);
  const p = await person(page, true);
  await p.comment(a.keyword);
  await p.problem("Follow status unavailable");
  await p.tap("GET PROMPT");
  await expect(p.link).toHaveCount(0);
  await expect(page.getByText("Locked", { exact: true })).toBeVisible();
  await p.problem("No problem");
});

test("retries a failed delivery without sending it twice", async ({ page }) => {
  const a = await automation(page);
  const p = await person(page, true);
  await p.comment(a.keyword);
  await p.problem("Sending the resource fails");
  await p.tap("GET PROMPT");
  await expect(p.link).toHaveCount(0);
  await page.getByRole("button", { name: "1 min" }).click();
  await expect(p.link).toHaveCount(1);
  await page.getByRole("button", { name: "Deliver the last webhook again" }).click();
  await expect(page.getByText(/3 duplicates ignored/)).toBeVisible();
  await expect(p.link).toHaveCount(1);
});

test("recovers a crash and an expired token", async ({ page }) => {
  const a = await automation(page);
  const p = await person(page, true);
  await p.comment(a.keyword);
  await p.problem("Access token expired");
  await p.tap("GET PROMPT");
  await expect(page.getByText("The simulated token has expired")).toBeVisible();
  await expect(p.link).toHaveCount(0);
  await page.getByRole("button", { name: "Reconnect" }).click();
  await expect(page.getByText("The simulated token has expired")).toBeHidden();
  await page.getByRole("button", { name: "Restart the server" }).click();
  await expect(page.getByText(/interrupted job/)).toBeVisible();
});

// Last on purpose: AutoBot remembers that this account refuses buttons.
test("falls back to text when buttons are refused, and the typed word continues", async ({ page }) => {
  const a = await automation(page);
  const p = await person(page, true);
  await p.problem("Buttons are refused");
  await p.comment(a.keyword);
  await expect(p.thread.getByText('Reply "GET" to receive it.', { exact: false })).toBeVisible();
  await p.say("GET");
  await expect(p.link).toHaveCount(1);
});
