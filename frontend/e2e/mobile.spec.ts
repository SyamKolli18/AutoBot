import { expect, test } from "@playwright/test";
import { automation, person } from "./helpers";

test("nothing is cut off on a phone", async ({ page }) => {
  const a = await automation(page);
  for (const width of [412, 360]) for (const path of ["/", "/automations", "/automations/new", `/automations/${a.id}`, `/automations/${a.id}/flow`, "/flow", "/accounts", "/media", "/inbox", "/contacts", "/resources", "/analytics", "/activity", "/health", "/settings", "/simulator"]) {
    await page.setViewportSize({ width, height: 800 }); await page.goto(path);
    await expect(page.locator("#main").locator("h1, .react-flow__node").first()).toBeVisible();
    const extra = await page.evaluate(() => { const m = document.querySelector("#main")!; return Math.max(m.scrollWidth - m.clientWidth, document.documentElement.scrollWidth - innerWidth); });
    expect(extra, `${path} scrolls sideways at ${width}`).toBeLessThanOrEqual(1);
  }
});

test("the menu, the flow tools and the simulator work by touch", async ({ page }) => {
  const a = await automation(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Open menu" }).tap();
  await page.getByRole("dialog").getByRole("link", { name: "Automations" }).tap();
  await expect(page.getByRole("heading", { name: "Automations", level: 1 })).toBeVisible();
  await page.goto(`/automations/${a.id}/flow`);
  await expect(page.locator(".react-flow__node").first()).toBeVisible();
  const before = await page.locator(".react-flow__node").count();
  await page.getByRole("button", { name: "Add a step" }).tap();
  await page.getByRole("dialog").getByRole("button", { name: "Add tag" }).tap();
  await expect(page.locator(".react-flow__node")).toHaveCount(before + 1);
  await page.getByRole("button", { name: "Step, preview and problems" }).tap();
  await page.getByRole("dialog").getByLabel("Tag").fill("mobile");
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).tap();
  await page.getByRole("button", { name: "Undo (Ctrl+Z)" }).tap();
  await page.getByRole("button", { name: "Undo (Ctrl+Z)" }).tap();
  await expect(page.locator(".react-flow__node")).toHaveCount(before);
  const p = await person(page, true);
  await p.comment(a.keyword);
  await p.tap("GET PROMPT");
  await expect(p.link).toHaveCount(1);
});
