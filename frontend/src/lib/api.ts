import { QueryClient } from "@tanstack/react-query";

export type Env = "live" | "sim";
let env: Env = localStorage.getItem("vf-env") === "sim" ? "sim" : "live";
let csrf = "";
export const getEnv = () => env;
export const setEnv = (e: Env) => { env = e; localStorage.setItem("vf-env", e); };
export const setCsrf = (t: string) => { csrf = t; };

export class ApiError extends Error {
  constructor(message: string, public status: number, public code: string, public details?: unknown) { super(message); }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; form?: FormData; env?: Env } = {}): Promise<T> {
  const method = opts.method ?? (opts.body !== undefined || opts.form ? "POST" : "GET");
  const headers: Record<string, string> = { "x-vf-env": opts.env ?? env };
  if (method !== "GET") headers["x-csrf-token"] = csrf;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  let r: Response;
  try {
    r = await fetch(`/api${path}`, { method, headers, body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined), credentials: "same-origin" });
  } catch {
    throw new ApiError("AutoBot could not be reached. Check that the server is running.", 0, "offline");
  }
  const data = await r.json().catch(() => null);
  if (!r.ok) {
    const e = data?.error;
    if (r.status === 401 && e?.code === "unauthenticated") window.dispatchEvent(new Event("vf-signed-out"));
    throw new ApiError(e?.message ?? `The server answered with error ${r.status}.`, r.status, e?.code ?? "http", e?.details);
  }
  return data as T;
}

export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 5_000, retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status >= 400 && e.status < 500), refetchOnWindowFocus: true } },
});

export function download(name: string, data: unknown) { saveFile(name, JSON.stringify(data, null, 2), "application/json"); }
export function saveFile(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
