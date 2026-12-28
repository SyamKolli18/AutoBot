import { expect, type Page } from "@playwright/test";

export const REEL = "How I edit reels";
export const unique = (p: string) => `${p}${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

export async function call<T = any>(page: Page, path: string, data?: unknown, method = data === undefined ? "GET" : "POST"): Promise<T> {
  const me = await (await page.request.get("/api/auth/me")).json();
  const r = await page.request.fetch(`/api${path}`, { method, data, headers: { "x-vf-env": "sim", "x-csrf-token": me.csrf_token } });
  expect(r.ok(), `${method} ${path}: ${await r.text()}`).toBeTruthy();
  return r.json();
}

/** A published automation with its own keyword, so tests can run side by side. */
export async function automation(page: Page, wizard: Record<string, unknown> = {}, url = "https://example.com/private-resource") {
  const keyword = unique("KEY");
  const resource = await call(page, "/resources", { name: `Resource ${keyword}`, category: "website", url, button_label: "DOWNLOAD NOW", enabled: true, track_clicks: true });
  const catalog = await call(page, "/automation-catalog");
  const account = (await call(page, "/accounts")).items[0].id;
  const a = await call(page, "/automations", { account_id: account, name: `Flow ${keyword}`, template: "comment_follow_link", wizard: { ...catalog.wizard_defaults, media_scope: "all", keywords: [keyword], resource_id: resource.id, ...wizard } });
  await call(page, `/automations/${a.id}/publish`, {});
  return { id: a.id as string, name: a.name as string, keyword, resource };
}

/** Opens the simulator as a brand-new person. */
export async function person(page: Page, follows = false) {
  const name = unique("p_").toLowerCase();
  await page.goto("/simulator");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByLabel("Username").fill(name);
  if (follows) await page.getByRole("switch", { name: "Already follows the account" }).click();
  await page.getByRole("button", { name: "Add person" }).click();
  await expect(page.getByRole("button", { name: new RegExp(name) })).toHaveAttribute("aria-pressed", "true");
  const thread = page.getByTestId("thread");
  return {
    name, thread,
    comment: async (text: string) => { await page.getByLabel("Comment", { exact: true }).fill(text); await page.getByRole("button", { name: "Post comment" }).click(); await expect(page.getByRole("list", { name: "Comments" }).getByText(text, { exact: false }).first()).toBeVisible(); },
    say: async (text: string) => { await page.getByLabel("Message", { exact: true }).fill(text); await page.getByRole("button", { name: "Send message" }).click(); await expect(thread.getByText(text, { exact: true }).last()).toBeVisible(); },
    tap: async (title: string) => { await thread.getByRole("button", { name: title }).last().click(); await expect(thread.getByText("Working…")).toBeHidden(); },
    follow: async () => { await page.getByRole("switch", { name: "Follows the account" }).click(); await expect(page.getByRole("switch", { name: "Follows the account" })).toBeChecked(); },
    problem: async (label: string) => { await page.getByRole("combobox", { name: "Problem" }).click(); await page.getByRole("option", { name: label }).click(); await expect(page.getByRole("combobox", { name: "Problem" })).toHaveText(label); },
    link: thread.getByRole("link", { name: /DOWNLOAD NOW/ }),
  };
}
