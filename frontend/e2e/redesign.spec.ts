import { AxeBuilder } from "@axe-core/playwright";
import { chromium, expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { automation, person } from "./helpers";

const quiet = (page: Page) => page.addInitScript(() => localStorage.setItem("vf-intro", "seen"));

test.describe("public page", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("plays the intro once and lets people skip it", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Skip intro" }).click();
    await expect(page.getByTestId("intro")).toHaveCount(0);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Turn Conversations\s*Into Automation\./);
    await page.reload();
    await expect(page.getByRole("link", { name: "Explore Demo" })).toBeVisible();
    await expect(page.getByTestId("intro")).toHaveCount(0);
    await page.getByRole("button", { name: "Replay intro" }).click();
    await expect(page.getByTestId("intro")).toBeVisible();
    await expect(page.getByTestId("intro")).toHaveCount(0, { timeout: 6000 }); // it ends by itself
  });

  test("the demo keeps the resource locked until the follow is confirmed, and sends nothing", async ({ page }) => {
    await quiet(page); await page.goto("/", { waitUntil: "networkidle" });
    const sent: string[] = [];
    page.on("request", (r) => { if (r.url().includes("/api/")) sent.push(r.url()); });
    await page.getByRole("link", { name: "Explore Demo" }).click();
    const chat = page.getByRole("log", { name: "Demo messages" });
    await page.getByRole("button", { name: "Nice video!" }).click();
    await expect(page.getByText("No match")).toBeVisible();
    await page.getByRole("button", { name: "PROMPT", exact: true }).click();
    await page.getByRole("group", { name: "Instagram's answer" }).getByRole("button", { name: "No answer" }).click();
    await chat.getByRole("button", { name: "GET PROMPT" }).click();
    await expect(chat.getByRole("button", { name: "TRY AGAIN" })).toBeVisible();
    await expect(chat.getByText("OPEN PROMPT")).toHaveCount(0);
    await page.getByRole("group", { name: "Instagram's answer" }).getByRole("button", { name: "Not following" }).click();
    await chat.getByRole("button", { name: "TRY AGAIN" }).click();
    await chat.getByRole("button", { name: "I HAVE FOLLOWED" }).click();
    await expect(chat.getByText("Almost there!")).toHaveCount(2);
    await expect(chat.getByText("OPEN PROMPT")).toHaveCount(0);
    await page.getByRole("group", { name: "Instagram's answer" }).getByRole("button", { name: "Following", exact: true }).click();
    await chat.getByRole("button", { name: "I HAVE FOLLOWED" }).last().click();
    await expect(chat.getByText("OPEN PROMPT")).toHaveCount(1);
    await expect(page.getByRole("img", { name: "Unlocked" })).toBeVisible();
    expect(sent).toEqual([]);
  });

  test("respects reduced motion with a still picture and no intro", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await expect(page.locator("[data-scene=still] img")).toBeVisible();
    expect(await page.locator("[data-scene=still] img").evaluate((i: HTMLImageElement) => i.decode().then(() => i.naturalWidth))).toBeGreaterThan(500);
    await expect(page.getByTestId("intro")).toHaveCount(0);
    await expect(page.locator("canvas")).toHaveCount(0);
  });

  for (const [name, width, height] of [["phone", 360, 800], ["tablet", 768, 1024], ["laptop", 1366, 768]] as const)
    test(`does not scroll sideways on a ${name}`, async ({ page }) => {
      const problems: string[] = [];
      page.on("pageerror", (e) => problems.push(e.message));
      await page.setViewportSize({ width, height }); await quiet(page); await page.goto("/");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      for (const h of await page.locator("main h2").all()) { await h.scrollIntoViewIfNeeded(); await expect(h).toBeInViewport(); }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      expect(problems).toEqual([]);
    });

  test("a computer without a graphics card gets the still picture and stays quick", async ({ channel, baseURL }) => {
    const browser = await chromium.launch({ channel, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
    try {
      const page = await browser.newPage({ baseURL });
      await quiet(page); await page.goto("/login");
      await page.getByLabel("Email address").fill("typed at once");
      await expect(page.locator("canvas")).toHaveCount(0);
      await page.goto("/welcome");
      await expect(page.locator("[data-scene=still] img")).toBeVisible();
      await page.getByRole("heading", { name: "The lock asks Instagram" }).evaluate((e) => e.scrollIntoView({ block: "center" }));
      await expect(page.locator("ol[aria-hidden] li", { hasText: "Verification" }).locator("> span").last()).toHaveClass(/font-medium/);
    } finally { await browser.close(); }
  });

  test("private pages stay closed and lead to the sign-in", async ({ page }) => {
    await quiet(page); await page.goto("/analytics");
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await page.getByRole("link", { name: "Public page", exact: true }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Turn Conversations/);
    expect((await page.request.get("/api/analytics/summary")).status()).toBe(401);
  });
});

test("Ctrl+K finds pages, automations and actions", async ({ page }) => {
  const a = await automation(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.keyboard.press("Control+k");
  const box = page.getByRole("combobox", { name: /Search/ }).or(page.getByPlaceholder("Search or jump to…"));
  await box.fill(a.keyword);
  await page.getByRole("option", { name: new RegExp(a.keyword) }).click();
  await expect(page).toHaveURL(new RegExp(a.id));
  await page.keyboard.press("Control+k"); await box.fill("health"); await expect(page.getByRole("option")).toHaveCount(1); await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "System Health" })).toBeVisible();
  await page.keyboard.press("Control+k"); await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
});

test("a change in the address alone updates the page", async ({ page }) => {
  await page.goto("/activity");
  await page.getByRole("button", { name: "Webhooks" }).click();
  await expect(page.getByRole("button", { name: "Webhooks" })).toHaveAttribute("aria-pressed", "true");
  await page.goBack();
  await expect(page.getByRole("button", { name: "Conversations" })).toHaveAttribute("aria-pressed", "true");
});

test("jumping to a section keeps the top bar in place", async ({ page }) => {
  const a = await automation(page);
  await page.goto(`/automations/${a.id}`);
  await page.locator("a[href='#resource']").click();
  await expect(page.getByRole("heading", { name: "What they receive" })).toBeInViewport();
  await expect(page.getByRole("button", { name: "Emergency stop" })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(1);
});

test("theme, motion and sidebar choices survive a reload", async ({ page }) => {
  await page.goto("/settings?tab=appearance");
  await page.getByRole("group", { name: "Theme" }).getByRole("button", { name: "Light" }).click();
  await page.getByRole("group", { name: "Motion" }).getByRole("button", { name: "Reduced" }).click();
  await page.getByRole("button", { name: "Collapse" }).click();
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/light/); await expect(page.locator("html")).toHaveClass(/reduce-motion/);
  await expect(page.getByRole("button", { name: "Expand the sidebar" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Automations" })).toBeVisible(); // still named as a rail
});

test("plays a draft and replays a real conversation on the canvas", async ({ page }) => {
  const a = await automation(page);
  await page.goto(`/automations/${a.id}/flow`);
  await page.getByRole("button", { name: "Play the flow" }).click();
  await page.getByRole("menuitem", { name: "never follows" }).click();
  await expect(page.locator("[data-run=active]")).toHaveCount(1);
  await expect(page.getByText("The path is complete")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".react-flow__node").filter({ hasText: "Send resource" }).locator("[data-run]")).toHaveAttribute("data-run", "idle");
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.locator("[data-run]")).toHaveCount(0);

  const p = await person(page, true);
  await p.comment(a.keyword); await p.tap("GET PROMPT"); await expect(p.link).toHaveCount(1);
  await page.goto("/activity");
  await page.getByRole("button", { name: new RegExp(p.name) }).first().click();
  await page.getByRole("link", { name: "Replay on the canvas" }).click();
  await expect(page.getByText("This conversation: completed")).toBeVisible({ timeout: 25_000 });
  await expect(page.locator(".react-flow__node").filter({ hasText: "Send resource" }).locator("[data-run]")).toHaveAttribute("data-run", "done");
});

test("the simulator replays what was recorded without sending it again", async ({ page }) => {
  const a = await automation(page), p = await person(page, true);
  await p.comment(a.keyword); await p.tap("GET PROMPT"); await expect(p.link).toHaveCount(1);
  const count = await p.thread.locator("[data-message]").count();
  const actions: string[] = [];
  page.on("request", (r) => { if (r.url().includes("/sim/action")) actions.push(r.url()); });
  await page.getByRole("button", { name: "Replay" }).click();
  await expect(p.thread.locator("[data-message]")).toHaveCount(1);
  await expect(page.getByText("Replay of what happened")).toBeVisible();
  await expect(page.getByText(/Seen from .* phone/)).toBeVisible({ timeout: 15_000 });
  await expect(p.thread.locator("[data-message]")).toHaveCount(count);
  expect(actions).toEqual([]);
});

test("exports analytics as a labelled CSV file", async ({ page }) => {
  await automation(page); await page.goto("/analytics");
  const waiting = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  const file = await waiting, text = await readFile(await file.path(), "utf8");
  expect(file.suggestedFilename()).toMatch(/^autobot-simulation-.*\.csv$/);
  expect(text).toContain("Simulation data, not real Instagram activity"); expect(text).toContain("Date,Comments,Matched keywords");
});

test("automations can be shown as cards", async ({ page }) => {
  const a = await automation(page); await page.goto("/automations");
  await page.getByRole("button", { name: "Card view" }).click(); await page.reload();
  await expect(page.getByRole("button", { name: "Card view" })).toHaveAttribute("aria-pressed", "true");
  const card = page.locator("#main li").filter({ hasText: a.keyword }).first();
  await card.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(card.getByRole("button", { name: "Resume", exact: true })).toBeVisible();
});

test("no screen has WCAG A or AA findings, in either theme", async ({ page }) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const a = await automation(page);
  await page.goto("/");
  for (const theme of ["dark", "light"]) {
    await page.evaluate((t) => localStorage.setItem("vf-theme", t), theme);
    for (const path of ["/welcome", "/", "/automations", "/automations/new", `/automations/${a.id}`, `/automations/${a.id}/flow`, "/simulator", "/inbox", "/analytics", "/activity", "/accounts", "/settings?tab=account", "/settings?tab=safety"]) {
      await page.goto(path, { waitUntil: "networkidle" });
      await expect(page.locator("h1, .react-flow__node").first()).toBeVisible();
      const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      expect(violations.map((v) => `${v.id}: ${v.nodes[0].html}`), `${path} in the ${theme} theme`).toEqual([]);
    }
  }
});
