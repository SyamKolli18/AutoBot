import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export const cn = (...v: ClassValue[]) => twMerge(clsx(v));

let zone = "Asia/Kolkata";
export const setZone = (z: string) => { zone = z; };
export const getZone = () => zone;

export function when(value?: string | null): string {
  if (!value) return "Never";
  return new Intl.DateTimeFormat("en-IN", { timeZone: zone, day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value));
}
export function day(value: string): string {
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${value}T00:00:00Z`));
}
export function clock(value: string): string {
  return new Intl.DateTimeFormat("en-IN", { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(new Date(value));
}
export function ago(value?: string | null): string {
  if (!value) return "Never";
  const s = Math.round((new Date(value).getTime() - Date.now()) / 1000);
  const f = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  for (const [unit, size] of [["day", 86400], ["hour", 3600], ["minute", 60]] as const) if (Math.abs(s) >= size) return f.format(Math.round(s / size), unit);
  return "Just now";
}
export const num = (n?: number | null) => (n == null ? "–" : new Intl.NumberFormat("en-IN").format(n));
export const pct = (n?: number | null) => (n == null ? "–" : `${n}%`);
export const bytes = (n: number) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`);
export const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

/** For <input type="datetime-local">, in the owner's time zone. */
export function localInput(value?: string | null): string {
  if (!value) return "";
  return new Intl.DateTimeFormat("sv-SE", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).format(new Date(value)).replace(" ", "T");
}
