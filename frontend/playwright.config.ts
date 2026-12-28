import { defineConfig, devices } from "@playwright/test";
import { existsSync } from "node:fs";
import { randomBytes } from "node:crypto";

// Workers inherit these, so every process agrees on the same throwaway owner.
process.env.E2E_SETUP_TOKEN ??= randomBytes(16).toString("hex");
process.env.E2E_PASSWORD ??= randomBytes(12).toString("hex");
const python = process.env.E2E_PYTHON ?? [`../backend/.venv/Scripts/python.exe`, `../backend/.venv/bin/python`].find(existsSync) ?? "python";
const port = Number(process.env.E2E_PORT ?? 8787);
const url = (p: number) => `http://127.0.0.1:${p}`;
const server = (p: number) => ({ command: `"${python}" e2e/server.py`, env: { E2E_PORT: String(p) }, url: `${url(p)}/readyz`, reuseExistingServer: false, timeout: 60_000, stdout: "pipe" as const });
// Windows has Edge built in, so no browser download is needed. Elsewhere run: npx playwright install chromium
const channel = process.env.E2E_CHANNEL ?? (process.platform === "win32" ? "msedge" : undefined);
const state = (name: string) => `e2e/.auth/${name}.json`;

export default defineConfig({
  testDir: "e2e", outputDir: "test-results", fullyParallel: true, workers: 5, timeout: 45_000, expect: { timeout: 10_000 }, reporter: [["list"]],
  use: { baseURL: url(port), channel, actionTimeout: 10_000, trace: "retain-on-failure", screenshot: "only-on-failure" },
  // The simulated Instagram has one fault switch per server, so tests that break things get a server of their own.
  webServer: [server(port), server(port + 1)],
  projects: [
    { name: "setup", testMatch: "setup.spec.ts" },
    { name: "setup-faults", testMatch: "setup.spec.ts", use: { baseURL: url(port + 1) } },
    { name: "faults", testMatch: "faults.spec.ts", dependencies: ["setup-faults"], use: { ...devices["Desktop Chrome"], channel, baseURL: url(port + 1), viewport: { width: 1440, height: 900 }, storageState: state("setup-faults") } },
    { name: "desktop", testIgnore: ["setup.spec.ts", "mobile.spec.ts", "faults.spec.ts", "last.spec.ts"], dependencies: ["setup"], use: { ...devices["Desktop Chrome"], channel, viewport: { width: 1440, height: 900 }, storageState: state("setup") } },
    { name: "mobile", testMatch: "mobile.spec.ts", dependencies: ["setup"], use: { ...devices["Pixel 7"], channel, storageState: state("setup") } },
    // Signs the owner out everywhere, so it has to run after everything else.
    { name: "last", testMatch: "last.spec.ts", dependencies: ["desktop", "mobile"], use: { ...devices["Desktop Chrome"], channel } },
  ],
});
