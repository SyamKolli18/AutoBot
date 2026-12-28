import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { automation, unique } from "./helpers";

test("builds, checks, saves, publishes, exports and restores a flow on the canvas", async ({ page }) => {
  await page.goto("/automations/new?blank=1");
  await page.getByLabel("Name").fill(unique("Canvas "));
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Add a trigger to begin")).toBeVisible();
  const canvas = page.getByTestId("canvas"), nodes = page.locator(".react-flow__node"), edges = page.locator(".react-flow__edge");
  const palette = (name: string) => page.locator("aside").getByRole("button", { name, exact: true });
  const node = (text: string) => nodes.filter({ hasText: text });
  const box = (await canvas.boundingBox())!;
  const drop = async (name: string, x: number, y: number) => { await palette(name).dragTo(canvas, { targetPosition: { x, y } }); };

  await drop("DM keyword", 200, 130);
  await drop("Send message", 560, 130);
  await expect(nodes).toHaveCount(2);
  const wire = async (from: string, to: string) => { await node(from).getByLabel(/Output: Next/).hover(); await page.mouse.down(); await node(to).getByLabel("Input").hover(); await page.mouse.up(); };
  await wire("DM keyword", "Send message");
  await expect(edges).toHaveCount(1);
  await node("DM keyword").click();
  await page.getByLabel("Keywords").fill("HELLO"); await page.getByLabel("Keywords").press("Enter");
  await page.getByRole("button", { name: /Problems/ }).click();
  await page.getByRole("button", { name: /Must fix.*The message is empty/ }).click();
  await page.getByLabel("Message").fill("Hi there");
  await expect(page.getByRole("button", { name: "Problems", exact: true })).toBeVisible();

  const tool = (name: RegExp) => page.getByRole("toolbar", { name: "Canvas tools" }).getByRole("button", { name });
  await tool(/Duplicate/).click(); await expect(nodes).toHaveCount(3);
  await tool(/Undo/).click(); await expect(nodes).toHaveCount(2);
  await tool(/Redo/).click(); await expect(nodes).toHaveCount(3);
  await tool(/Delete/).click(); await expect(nodes).toHaveCount(2);
  await node("DM keyword").click();
  await page.keyboard.press("Control+c"); await page.keyboard.press("Control+v"); await expect(nodes).toHaveCount(3);
  await page.keyboard.press("Delete"); await expect(nodes).toHaveCount(2);
  await edges.first().click({ force: true }); await page.keyboard.press("Delete"); await expect(edges).toHaveCount(0);
  await page.keyboard.press("Control+z"); await expect(edges).toHaveCount(1);
  await tool(/Tidy/).click();
  await expect(page.locator(".react-flow__minimap")).toBeVisible();
  await page.mouse.move(box.x + 300, box.y + 400); await page.mouse.wheel(0, -200);

  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.locator("aside").getByText("Hi there")).toBeVisible();
  await page.getByRole("button", { name: /^Save/ }).click(); await expect(page.getByText("Draft saved.")).toBeVisible();
  await page.getByRole("button", { name: "Publish" }).click(); await expect(page.getByText(/is live/)).toBeVisible();

  await node("Send message").click(); await page.getByLabel("Message").fill("Second version");
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText("Unsaved")).toBeHidden();
  const menu = async (item: string) => { await page.getByRole("button", { name: "More flow actions" }).click(); await page.getByRole("menuitem", { name: item }).click(); };
  await menu("Version history");
  await expect(page.getByText("Version 2")).toBeVisible();
  await page.getByRole("listitem").filter({ hasText: "Version 1" }).getByRole("button", { name: "Restore" }).click();
  await expect(node("Hi there")).toBeVisible();

  const [file] = await Promise.all([page.waitForEvent("download"), menu("Export as JSON")]);
  const data = JSON.parse(await readFile((await file.path())!, "utf8"));
  expect(data.graph.nodes).toHaveLength(2);
  await page.locator("input[type=file]").setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from("{}") });
  await expect(page.getByText("This file is not a VictorFlow automation.")).toBeVisible();
  data.graph.nodes = data.graph.nodes.slice(0, 1); data.graph.edges = [];
  await page.locator("input[type=file]").setInputFiles({ name: "y.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(data)) });
  await expect(nodes).toHaveCount(1);

  await page.getByRole("link", { name: "Back to automations" }).click(); // unsaved work is protected
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(nodes).toHaveCount(1);
  await page.getByRole("link", { name: "Back to automations" }).click();
  await page.getByRole("button", { name: "Leave without saving" }).click();
  await expect(page.getByRole("heading", { name: "Automations", level: 1 })).toBeVisible();
});

test("explains that editing the flow replaces the guided editor", async ({ page }) => {
  const a = await automation(page);
  await page.goto(`/automations/${a.id}/flow`);
  const reply = page.locator(".react-flow__node").filter({ hasText: "Private reply" });
  await reply.click();
  await page.getByLabel("Message").fill("Edited on the canvas");
  await page.getByRole("button", { name: /^Save/ }).click();
  await expect(page.getByText("Edit this as a flow from now on?")).toBeVisible();
  await page.getByRole("button", { name: "Save as a flow" }).click();
  await expect(page.getByText("Draft saved.")).toBeVisible();
  await page.goto(`/automations/${a.id}`);
  await expect(page).toHaveURL(/\/flow$/);
});
