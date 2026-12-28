import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./app";
import { ConfirmProvider, TipProvider } from "./components/ui/overlay";
import { queryClient } from "./lib/api";
import { SessionProvider } from "./lib/session";

type Route = (init: RequestInit) => [number, unknown];
let routes: Record<string, Route>;
const calls: [string, any][] = [];
beforeEach(() => {
  queryClient.clear(); calls.length = 0;
  routes = {};
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const path = url.replace("/api", "").split("?")[0];
    calls.push([path, init.body ? JSON.parse(String(init.body)) : null]);
    const [status, body] = routes[path]?.(init) ?? [404, { error: { code: "not_found", message: "missing" } }];
    return new Response(JSON.stringify(body), { status });
  }));
});
const open = (path = "/") => render(
  <QueryClientProvider client={queryClient}><TipProvider><ConfirmProvider><RouterProvider router={createMemoryRouter([{ path: "*", element: <SessionProvider><App /></SessionProvider> }], { initialEntries: [path] })} /></ConfirmProvider></TipProvider></QueryClientProvider>);
const signedOut = (setup: boolean) => { routes["/auth/me"] = () => [401, { error: { code: "unauthenticated", message: "Sign in" } }]; routes["/auth/status"] = () => [200, { setup_required: setup }]; };
const owner = { mfa_pending: false, csrf_token: "c", email: "o@example.com", display_name: "Owner", timezone: "Asia/Kolkata", two_factor_enabled: false, recovery_codes_left: 0 };

describe("app", () => {
  it("checks the setup form before sending it", async () => {
    signedOut(true); open();
    await userEvent.type(await screen.findByLabelText("Password"), "short");
    await userEvent.type(screen.getByLabelText("Repeat password"), "other");
    await userEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText("Use at least 12 characters")).toBeInTheDocument();
    expect(screen.getByText("Enter a valid email address")).toBeInTheDocument();
    expect(calls.some(([p]) => p === "/auth/setup")).toBe(false);
  });
  it("shows a failed sign-in and asks for the second factor when needed", async () => {
    signedOut(false);
    routes["/auth/login"] = () => [401, { error: { code: "invalid_credentials", message: "The email address or password is not correct." } }];
    open("/login");
    await userEvent.type(await screen.findByLabelText("Email address"), "o@example.com"); await userEvent.type(screen.getByLabelText("Password"), "wrong password");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("not correct");
    routes["/auth/login"] = () => [200, { mfa_required: true }]; routes["/auth/me"] = () => [200, { mfa_pending: true, csrf_token: "c" }];
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("heading", { name: "Two-factor code" })).toBeInTheDocument();
  });
  it("shows the public page to visitors, without asking for private data", async () => {
    signedOut(false); localStorage.clear(); open();
    await userEvent.click(await screen.findByRole("button", { name: "Skip intro" }, { timeout: 8000 }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Turn Conversations");
    expect(screen.getByRole("link", { name: "Explore Demo" })).toHaveAttribute("href", "#demo");
    expect(localStorage.getItem("vf-intro")).toBe("seen");
    expect(calls.map(([p]) => p).filter((p) => !p.startsWith("/auth/"))).toEqual([]);
    await userEvent.click(screen.getAllByRole("link", { name: "Sign In" })[0]);
    expect(await screen.findByLabelText("Email address")).toBeInTheDocument();
  }, 15_000);
  it("never invents numbers in live mode", async () => {
    routes["/auth/me"] = () => [200, owner]; routes["/accounts"] = () => [200, { items: [], app: {} }]; routes["/notifications"] = () => [200, { unread: 0, emergency_stop: false, items: [] }];
    open();
    expect(await screen.findByText("Try it before you connect Instagram", undefined, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.queryByText("Matched keywords")).not.toBeInTheDocument();
    expect(await screen.findByRole("alert", undefined, { timeout: 4000 })).toHaveTextContent("missing");
  });
  it("handles an unknown address", async () => {
    routes["/auth/me"] = () => [200, owner]; open("/nowhere");
    expect(await screen.findByText("This page does not exist")).toBeInTheDocument();
  });
});
