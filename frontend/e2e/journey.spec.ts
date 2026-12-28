import { expect, test } from "@playwright/test";
import { automation, person, unique } from "./helpers";

test("builds an automation in the guided editor and plays the whole comment-to-link journey", async ({ page }) => {
  const word = unique("GIFT");
  await page.goto("/automations/new");
  await page.getByRole("radio", { name: /Comment to Follow to Link/i }).click();
  await page.getByLabel("Name").fill(`Journey ${word}`);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "What starts it" })).toBeVisible();
  await page.locator("#trigger").getByRole("button", { name: /starter pack/i }).click();
  for (const k of ["PROMPT", "AI", "SEND", "LINK"]) await page.locator("#trigger").getByRole("button", { name: `Remove ${k}` }).click();
  await page.getByLabel("Keywords").fill(word); await page.getByLabel("Keywords").press("Enter");

  await page.getByRole("button", { name: "Publish" }).click(); // the resource is still missing
  await expect(page.getByText("Choose a resource").last()).toBeVisible();
  await page.locator("#resource").getByRole("button", { name: "New" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill(`Pack ${word}`);
  await dialog.getByRole("textbox", { name: "Link", exact: true }).fill("http://not-secure.example.com");
  await dialog.getByRole("button", { name: "Add resource" }).click();
  await expect(dialog.getByText("Enter a link that starts with https://")).toBeVisible();
  await dialog.getByRole("textbox", { name: "Link", exact: true }).fill("https://drive.google.com/file/d/secret-file/view");
  await dialog.getByRole("button", { name: "Add resource" }).click();
  await expect(page.getByRole("combobox", { name: "Resource" })).toHaveText(`Pack ${word}`);
  await page.getByLabel("Opening DM").fill(`Hello from ${word}`);
  await expect(page.getByRole("complementary").getByText(`Hello from ${word}`)).toBeVisible(); // live preview
  await page.getByRole("button", { name: "Test", exact: true }).click();

  await expect(page).toHaveURL(/simulator\?media=/);
  const p = await person(page);
  await page.getByRole("combobox", { name: "Reel" }).click(); await page.getByRole("option", { name: /starter pack/i }).click();
  await p.comment(`${word.toLowerCase()} please`);
  await expect(page.getByTestId("public-reply")).toBeVisible();
  await expect(p.thread.getByText(`Hello from ${word}`)).toBeVisible();
  await p.tap("GET PROMPT");
  await expect(p.thread.getByRole("link", { name: /FOLLOW NOW/ })).toBeVisible();
  await expect(p.link).toHaveCount(0);

  await p.say("I followed you"); // a claim proves nothing
  await expect(p.link).toHaveCount(0);
  await page.waitForTimeout(8500); // the check has a short cooldown
  await p.tap("I HAVE FOLLOWED"); // neither does a tap
  await expect(page.getByText("Locked", { exact: true })).toBeVisible();
  await expect(p.link).toHaveCount(0);

  await p.follow();
  await page.getByRole("button", { name: "1 min" }).click();
  await page.waitForTimeout(500);
  await p.thread.getByRole("button", { name: /I HAVE FOLLOWED|CHECK AGAIN|TRY AGAIN/i }).last().click();
  await expect(p.link).toHaveCount(1);
  await expect(page.getByText("Delivered")).toBeVisible();
  const href = (await p.link.getAttribute("href"))!;
  expect(href).not.toContain("drive.google.com"); // tracked link, the address itself is not in the chat
  const r = await page.request.get(href, { maxRedirects: 0 });
  expect(r.status()).toBeGreaterThanOrEqual(302); expect(r.headers().location).toBe("https://drive.google.com/file/d/secret-file/view");
});

test("sends a follower the resource without asking them to follow", async ({ page }) => {
  const a = await automation(page);
  const p = await person(page, true);
  await p.comment(a.keyword);
  await p.tap("GET PROMPT");
  await expect(p.link).toHaveCount(1);
  await expect(p.thread.getByRole("link", { name: /FOLLOW NOW/ })).toHaveCount(0);
});

test("ignores unrelated comments and duplicate webhooks", async ({ page }) => {
  const a = await automation(page);
  const p = await person(page, true);
  await p.comment("Nice video");
  await expect(page.getByText("No match")).toBeVisible();
  await expect(p.thread.getByText("No messages yet", { exact: false })).toBeVisible();
  await p.comment(a.keyword);
  await expect(p.thread.locator("[data-message=out]")).toHaveCount(1);
  await p.comment(a.keyword); // the same person again, inside the cooldown
  await expect(page.getByText("Cooldown")).toBeVisible();
  await expect(p.thread.locator("[data-message=out]")).toHaveCount(1);
});

test("stops messaging after STOP", async ({ page }) => {
  const a = await automation(page);
  const p = await person(page, true);
  await p.comment(a.keyword);
  await p.say("STOP");
  await expect(page.getByText("Stopped", { exact: true })).toBeVisible();
  await p.comment(`${a.keyword} again`);
  await expect(page.getByText("Opted out", { exact: true })).toBeVisible();
  await expect(p.thread.locator("[data-message=out]")).toHaveCount(1);
});
