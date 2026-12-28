import { expect, test } from "@playwright/test";
import { automation, call, person, unique } from "./helpers";

const PAGES = [["Dashboard", /Welcome back/], ["Automations", "Automations"], ["Flow Builder", "Flow Builder"], ["Instagram Accounts", "Instagram Accounts"], ["Reels & Posts", "Reels & Posts"], ["Inbox", "Inbox"], ["Contacts", "Contacts"], ["Resources", "Resources"], ["Analytics", "Analytics"], ["Activity Logs", "Activity Logs"], ["System Health", "System Health"], ["Settings", "Settings"], ["Simulator", "Simulator"]] as const;

test("every sidebar item opens its page without errors, in both workspaces and themes", async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  await page.goto("/");
  for (const env of ["Simulation", "Live"]) {
    await page.getByRole("group", { name: "Environment" }).getByRole("button", { name: env }).click();
    for (const [item, title] of PAGES) {
      await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: item, exact: true }).click();
      if (env === "Live" && item === "Simulator") await expect(page.getByText("The simulator needs simulation mode")).toBeVisible();
      else await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
      await expect(page.locator("#main").getByRole("alert")).toHaveCount(0);
    }
    await page.getByRole("button", { name: /Use (light|dark) theme/ }).click();
  }
  await expect(page.locator("html")).not.toHaveClass(/light/);
  expect(problems).toEqual([]);
});

test("live mode shows no simulated data", async ({ page }) => {
  await automation(page);
  await page.goto("/automations");
  await expect(page.getByText(/^Flow KEY/).first()).toBeVisible();
  await page.getByRole("button", { name: "Live", exact: true }).click();
  await expect(page.getByText("No automations yet")).toBeVisible();
  await expect(page.getByText("SIMULATION MODE")).toBeHidden();
});

test("shows a conversation in the inbox, the contact and the activity log", async ({ page }) => {
  const a = await automation(page);
  const p = await person(page, true);
  await p.comment(a.keyword);
  await p.tap("GET PROMPT");
  await expect(p.link).toHaveCount(1);

  await page.goto("/inbox");
  await page.getByLabel("Search conversations").fill(p.name);
  await page.getByRole("button", { name: new RegExp(p.name) }).click();
  await page.getByLabel("Reply", { exact: true }).fill("Typed by the owner");
  await page.getByRole("button", { name: "Send reply" }).click();
  await expect(page.getByText(/sent by you/)).toBeVisible();
  await page.getByLabel("New tag").fill("vip"); await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("button", { name: "Remove tag vip" })).toBeVisible();
  await page.getByRole("button", { name: "Pause automation" }).click();
  await expect(page.getByRole("button", { name: "Resume automation" })).toBeVisible();

  await page.goto("/contacts");
  await page.getByLabel("Search contacts").fill(p.name);
  await page.getByRole("button", { name: new RegExp(p.name) }).click();
  const drawer = page.getByRole("dialog");
  await drawer.getByLabel("New note").fill("Met at the workshop"); await drawer.getByRole("button", { name: "Add note" }).click();
  await expect(drawer.getByText("Met at the workshop")).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent("download"), drawer.getByRole("button", { name: "Export data" }).click()]);
  expect(file.suggestedFilename()).toContain(p.name);

  await page.goto("/activity");
  await page.getByRole("button", { name: new RegExp(`${a.name}.*${p.name}`) }).click();
  await expect(page.getByRole("dialog").getByText("Verify follower")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.goto("/contacts?open=" + (await call(page, `/contacts?q=${p.name}`)).items[0].id);
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("button", { name: "Delete contact" }).click();
  await expect(page.getByText("were deleted")).toBeVisible();
  expect((await call(page, `/contacts?q=${p.name}`)).total).toBe(0);
});

test("manages resources, including a file", async ({ page }) => {
  const name = unique("File ");
  await page.goto("/resources");
  await page.getByRole("button", { name: "New resource" }).first().click();
  await page.getByRole("button", { name: "Upload a file" }).click();
  await page.locator("input[type=file]").setInputFiles({ name: "guide.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%test\n") });
  await page.getByRole("dialog").getByLabel("Name").fill(name);
  await page.getByRole("button", { name: "Add resource" }).click();
  await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  await page.getByRole("button", { name: `More actions for ${name}` }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete resource" }).click();
  await expect(page.getByRole("button", { name, exact: true })).toBeHidden();
});

test("pauses, resumes, duplicates and deletes an automation", async ({ page }) => {
  const a = await automation(page);
  await page.goto("/automations");
  await page.getByLabel("Search automations").fill(a.keyword);
  await expect(page.getByRole("listitem").filter({ hasText: a.keyword })).toHaveCount(1);
  await page.getByRole("listitem").filter({ hasText: a.keyword }).getByRole("button", { name: "Pause", exact: true }).click();
  await page.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await page.getByRole("button", { name: /More actions for/ }).click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: a.keyword })).toHaveCount(2);
  await page.getByRole("button", { name: `More actions for ${a.name}`, exact: true }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete automation" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: a.keyword })).toHaveCount(1);
});

test("filters dates, shows numbers as a table and saves settings", async ({ page }) => {
  await page.goto("/analytics");
  await page.getByRole("button", { name: "Custom" }).click();
  await page.getByLabel("Start date").fill("2026-01-01"); await page.getByLabel("End date").fill("2026-01-31");
  const daily = page.getByRole("group", { name: "Daily automation activity" });
  await expect(daily.getByText("Nothing recorded in this period")).toBeVisible();
  await daily.getByRole("button", { name: "Show table" }).click();
  await expect(daily.getByRole("columnheader", { name: "Opening DMs" })).toBeVisible();
  await page.goto("/settings");
  const field = page.getByLabel("Seconds between checks"), seconds = String(100 + Math.floor(Math.random() * 3000));
  await field.fill(seconds);
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Settings saved.")).toBeVisible();
  await page.reload();
  await expect(field).toHaveValue(seconds);
});

test("schedules an automation", async ({ page }) => {
  const a = await automation(page);
  await page.goto("/automations");
  const row = page.getByRole("listitem").filter({ hasText: a.keyword });
  const open = async () => { await row.getByRole("button", { name: /More actions for/ }).click(); await page.getByRole("menuitem", { name: "Schedule" }).click(); };
  await open();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Start").fill("2031-01-02T09:00");
  await dialog.getByLabel("End").fill("2031-01-01T09:00");
  await expect(dialog.getByText("The end must be after the start.")).toBeVisible();
  await dialog.getByLabel("End").fill("2031-01-03T18:30");
  await dialog.getByRole("button", { name: "Save schedule" }).click();
  await expect(row.getByText("Not started yet")).toBeVisible();
  await expect(row.getByText(/From 2 Jan 2031/)).toBeVisible();
  const p = await person(page, true);
  await p.comment(a.keyword);
  await expect(page.getByText("No match")).toBeVisible();
  await page.goto("/automations");
  await open();
  await expect(dialog.getByLabel("End")).toHaveValue("2031-01-03T18:30");
  await dialog.getByRole("button", { name: "Remove schedule" }).click();
  await expect(row.getByText("Not started yet")).toBeHidden();
});
