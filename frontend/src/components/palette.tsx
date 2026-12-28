import { useQuery } from "@tanstack/react-query";
import { Command } from "cmdk";
import { FlaskConical, Moon, Plus, Radio, Search, Sun, User, Zap } from "lucide-react";
import { useDeferredValue, useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@/lib/api";
import { useTheme } from "@/lib/prefs";
import { useSession } from "@/lib/session";
import type { Automation, Paged } from "@/lib/types";
import { NAV } from "./shell";

/** Every typed word has to appear. Names that start with it come first. */
const match = (value: string, search: string) => { const v = value.toLowerCase(), words = search.toLowerCase().split(/\s+/).filter(Boolean); return words.every((w) => v.includes(w)) ? (words.some((w) => v.includes(` ${w}`)) ? 1 : 0.5) : 0; };

/** Ctrl+K: go anywhere, find an automation or a person, or run a common action. */
export function Palette({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const { env, switchEnv } = useSession();
  const { light, toggle } = useTheme();
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const q = useDeferredValue(text.trim());
  useEffect(() => { if (open) setText(""); }, [open]);
  const automations = useQuery({ queryKey: ["automations", env, "", ""], queryFn: () => api<{ items: Automation[] }>("/automations"), enabled: open });
  const people = useQuery({ queryKey: ["contacts", env, "palette", q], queryFn: () => api<Paged<{ id: string; username: string | null }>>(`/contacts?q=${encodeURIComponent(q)}&page_size=5`), enabled: open && q.length > 1 });
  const go = (fn: () => void) => () => { onOpenChange(false); fn(); };
  const item = (key: string, icon: ReactNode, label: string, run: () => void, hint?: string) => (
    <Command.Item key={key} value={`${key} ${label}`} onSelect={go(run)} className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-muted transition-colors data-[selected=true]:bg-hover data-[selected=true]:text-text [&_svg]:size-4 [&_svg]:shrink-0">{icon}<span className="min-w-0 flex-1 truncate">{label}</span>{hint && <span className="text-xs text-faint">{hint}</span>}</Command.Item>);
  const group = "[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-faint";
  return (
    <Command.Dialog open={open} onOpenChange={onOpenChange} label="Search and commands" filter={match} overlayClassName="veil fixed inset-0 z-50" contentClassName="modal fixed inset-x-0 top-[12dvh] z-50 mx-auto w-[calc(100vw-2rem)] max-w-xl overflow-hidden rounded-2xl border border-line-strong bg-card shadow-pop">
      <div className="flex items-center gap-3 border-b border-line px-4"><Search className="size-4 text-faint" aria-hidden /><Command.Input value={text} onValueChange={setText} placeholder="Search or jump to…" className="h-13 flex-1 bg-transparent text-[0.95rem] outline-none focus-visible:outline-none" /><kbd className="rounded border border-line-strong px-1.5 py-0.5 text-xs text-faint">Esc</kbd></div>
      <Command.List className="max-h-[min(26rem,60dvh)] overflow-y-auto p-2">
        <Command.Empty className="px-3 py-8 text-center text-sm text-muted">Nothing matches “{text}”.</Command.Empty>
        <Command.Group heading="Actions" className={group}>
          {item("new create", <Plus />, "New automation", () => navigate("/automations/new"))}
          {env === "sim" ? item("live switch workspace", <Radio />, "Switch to live", () => switchEnv("live")) : item("sim switch workspace", <FlaskConical />, "Switch to simulation", () => switchEnv("sim"))}
          {item("theme appearance", light ? <Moon /> : <Sun />, light ? "Use dark theme" : "Use light theme", toggle)}
        </Command.Group>
        <Command.Group heading="Go to" className={group}>{NAV.flatMap((g) => g.items).map(([to, label, icon]) => item(`page ${to}`, icon, label, () => navigate(to)))}</Command.Group>
        {!!automations.data?.items.length && <Command.Group heading="Automations" className={group}>{automations.data.items.slice(0, 50).map((a) => item(`automation ${a.id}`, <Zap />, a.name, () => navigate(a.has_wizard ? `/automations/${a.id}` : `/automations/${a.id}/flow`), a.status))}</Command.Group>}
        {!!people.data?.items.length && <Command.Group heading="People" className={group}>{people.data.items.map((c) => item(`person ${q} ${c.id}`, <User />, c.username ?? "Unknown person", () => navigate(`/contacts?open=${c.id}`)))}</Command.Group>}
      </Command.List>
    </Command.Dialog>
  );
}
