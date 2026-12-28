import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, setCsrf, setEnv } from "./api";

const reply = (status: number, body: unknown) => vi.fn(async (_url: string, _init: RequestInit) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status }));
afterEach(() => vi.unstubAllGlobals());

describe("api client", () => {
  it("sends the workspace always and the CSRF token on writes only", async () => {
    const f = reply(200, { ok: true });
    vi.stubGlobal("fetch", f);
    setCsrf("token-1"); setEnv("sim");
    await api("/a"); await api("/b", { body: { x: 1 } });
    const [get, post] = f.mock.calls.map((c) => c[1].headers as Record<string, string>);
    expect(get["x-vf-env"]).toBe("sim"); expect(get["x-csrf-token"]).toBeUndefined();
    expect(post["x-csrf-token"]).toBe("token-1"); expect(f.mock.calls[1][1].method).toBe("POST");
  });
  it("turns server errors into readable ones", async () => {
    vi.stubGlobal("fetch", reply(409, { error: { code: "conflict", message: "Changed in another tab." } }));
    await expect(api("/a")).rejects.toMatchObject({ status: 409, code: "conflict", message: "Changed in another tab." });
  });
  it("survives replies that are not JSON", async () => {
    vi.stubGlobal("fetch", reply(502, "<html>"));
    await expect(api("/a")).rejects.toThrow("The server answered with error 502.");
  });
  it("announces a lost session and an unreachable server", async () => {
    const out = vi.fn(); window.addEventListener("vf-signed-out", out);
    vi.stubGlobal("fetch", reply(401, { error: { code: "unauthenticated", message: "Sign in" } }));
    await expect(api("/a")).rejects.toBeInstanceOf(ApiError);
    expect(out).toHaveBeenCalledOnce();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("x"); }));
    await expect(api("/a")).rejects.toMatchObject({ code: "offline" });
  });
});
