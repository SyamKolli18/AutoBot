import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Activity, AtSign, Bell, ChartNoAxesCombined, Clapperboard, FlaskConical, FolderDown, HeartPulse, House, Inbox, LayoutDashboard, LogOut, Menu as MenuIcon, Moon, OctagonX, PanelLeftClose, PanelLeftOpen, Play, Search, Settings, Sun, Users, Workflow, Zap } from "lucide-react";
import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useTheme } from "@/lib/prefs";
import { useSession } from "@/lib/session";
import { ago, cn } from "@/lib/utils";
import { Mark, Wordmark } from "./brand";
import { Button } from "./ui/button";
import { Badge, Segmented } from "./ui/display";
import { Drawer, Menu, Tip, useConfirm } from "./ui/overlay";

const Palette = lazy(async () => ({ default: (await import("./palette")).Palette }));

export const NAV: { title: string; items: [string, string, ReactNode][] }[] = [
  { title: "", items: [["/", "Dashboard", <LayoutDashboard />], ["/simulator", "Simulator", <FlaskConical />]] },
  { title: "Build", items: [["/automations", "Automations", <Zap />], ["/flow", "Flow Builder", <Workflow />], ["/media", "Reels & Posts", <Clapperboard />], ["/resources", "Resources", <FolderDown />]] },
  { title: "People", items: [["/inbox", "Inbox", <Inbox />], ["/contacts", "Contacts", <Users />]] },
  { title: "Insight", items: [["/analytics", "Analytics", <ChartNoAxesCombined />], ["/activity", "Activity Logs", <Activity />], ["/health", "System Health", <HeartPulse />]] },
  { title: "Setup", items: [["/accounts", "Instagram Accounts", <AtSign />], ["/settings", "Settings", <Settings />]] },
];

function Nav({ onNavigate, rail, id }: { onNavigate?: () => void; rail?: boolean; id: string }) {
  return (
    <nav aria-label="Main" className="flex flex-1 flex-col gap-4 overflow-y-auto overflow-x-hidden px-3 pb-4 pt-1">
      {NAV.map((g) => (
        <div key={g.title} className="flex flex-col gap-0.5">
          {g.title && (rail ? <div className="mx-2 mb-2 border-t border-line" /> : <p className="px-3 pb-1 text-xs text-faint">{g.title}</p>)}
          {g.items.map(([to, label, icon]) => {
            const link = (
              <NavLink key={to} to={to} end={to === "/"} onClick={onNavigate} aria-label={rail ? label : undefined} className={({ isActive }) => cn("relative flex h-9 shrink-0 items-center gap-3 rounded-lg px-3 text-sm transition-colors [&_svg]:size-[1.05rem] [&_svg]:shrink-0", isActive ? "font-medium text-text [&_svg]:text-gold-ink" : "text-muted hover:text-text")}>
                {({ isActive }) => <>{isActive && <motion.span layoutId={`nav-${id}`} className="absolute inset-0 rounded-lg border border-line-strong bg-raised" transition={{ type: "spring", stiffness: 480, damping: 40 }} />}<span className="relative flex items-center gap-3">{icon}{!rail && <span className="whitespace-nowrap">{label}</span>}</span></>}
              </NavLink>);
            return rail ? <Tip key={to} text={label} side="right"><div>{link}</div></Tip> : link;
          })}
        </div>
      ))}
    </nav>
  );
}

type Notifications = { unread: number; emergency_stop: boolean; items: { id: string; level: string; title: string; body: string; link: string | null; count: number; read: boolean; created_at: string }[] };

export function useNotifications() {
  const { env } = useSession();
  return useQuery({ queryKey: ["notifications", env], queryFn: () => api<Notifications>("/notifications"), refetchInterval: 20_000 });
}

/** One switch for the emergency stop, wherever it is shown. Turning it on asks first. */
export function useEmergencyStop() {
  const { env } = useSession();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const on = !!useNotifications().data?.emergency_stop;
  const stop = useMutation({
    mutationFn: (enabled: boolean) => api("/system/emergency-stop", { body: { enabled } }),
    onSuccess: (_, x) => { void qc.invalidateQueries(); toast[x ? "warning" : "success"](x ? "All automation is stopped." : "Automation is running again."); },
    onError: (e) => toast.error(e.message),
  });
  const toggle = async () => {
    if (on) return stop.mutate(false);
    if (await confirm({ title: "Stop all automation?", body: `No ${env === "sim" ? "simulated " : ""}message, reply or link will be sent until you turn it back on. Messages that are waiting stay in the queue.`, confirm: "Stop everything", danger: true })) stop.mutate(true);
  };
  return { on, toggle, pending: stop.isPending };
}

export function Shell() {
  const { me, env, switchEnv, reload } = useSession();
  const { light, toggle } = useTheme();
  const [nav, setNav] = useState(false);
  const [bell, setBell] = useState(false);
  const [search, setSearch] = useState(false);
  const [narrow, setNarrow] = useState(() => localStorage.getItem("vf-sidebar") === "narrow");
  const { data: notes } = useNotifications();
  const emergency = useEmergencyStop();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const logout = async () => { try { await api("/auth/logout", { method: "POST" }); } catch { /* the session is already gone */ } qc.clear(); navigate("/"); await reload(); };
  const full = /\/flow$/.test(pathname) && pathname !== "/flow";
  const rail = narrow || full;
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setSearch((v) => !v); } };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);
  const fold = () => { setNarrow(!narrow); localStorage.setItem("vf-sidebar", narrow ? "wide" : "narrow"); };

  return (
    <div className="flex h-full">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[90] focus:rounded-lg focus:bg-gold focus:px-4 focus:py-2 focus:text-on-gold">Skip to content</a>
      <aside className={cn("hidden shrink-0 flex-col border-r border-line bg-sidebar transition-[width] duration-300 ease-out lg:flex", rail ? "w-[4.4rem]" : "w-60")}>
        <Link to="/" aria-label="AutoBot dashboard" className={cn("flex h-16 shrink-0 items-center", rail ? "justify-center" : "px-5")}>{rail ? <Mark className="size-8" /> : <Wordmark />}</Link>
        <Nav rail={rail} id="side" />
        {!full && <div className="border-t border-line p-3"><Button variant="ghost" size="sm" className={cn("w-full", !rail && "justify-start")} aria-label={rail ? "Expand the sidebar" : undefined} onClick={fold}>{rail ? <PanelLeftOpen /> : <><PanelLeftClose />Collapse</>}</Button></div>}
      </aside>
      <Drawer open={nav} onOpenChange={setNav} title="Menu" side="left"><div className="pt-3"><Nav id="drawer" onNavigate={() => setNav(false)} /></div></Drawer>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center gap-2 border-b border-line bg-sidebar px-3 max-[380px]:gap-1 sm:px-5">
          <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu" onClick={() => setNav(true)}><MenuIcon /></Button>
          <Segmented label="Environment" value={env} onChange={switchEnv} options={[{ value: "live", label: "Live" }, { value: "sim", label: "Simulation" }]} />
          <button type="button" onClick={() => setSearch(true)} className="ml-2 hidden h-9 w-full max-w-72 items-center gap-2.5 rounded-[10px] border border-line-strong bg-bg px-3 text-sm text-faint transition-colors hover:border-faint hover:text-muted md:flex"><Search className="size-4" aria-hidden />Search or jump to…<kbd className="ml-auto rounded border border-line-strong px-1.5 text-xs">Ctrl K</kbd></button>
          <div className="flex-1" />
          <Button variant="ghost" size="icon" className="max-sm:hidden md:hidden" aria-label="Search" onClick={() => setSearch(true)}><Search /></Button>
          <Tip text={emergency.on ? "Let automation run again" : "Stop every automation now"}>
            <Button variant={emergency.on ? "primary" : "danger"} size="sm" onClick={emergency.toggle} loading={emergency.pending} aria-label={emergency.on ? "Resume automation" : "Emergency stop"}>
              {emergency.on ? <Play /> : <OctagonX />}<span className="hidden xl:inline">{emergency.on ? "Resume" : "Emergency stop"}</span>
            </Button>
          </Tip>
          <Button variant="ghost" size="icon" className="relative" aria-label={`Notifications, ${notes?.unread ?? 0} unread`} onClick={() => { setBell(true); if (notes?.unread) void api("/notifications/read", { method: "POST" }).then(() => qc.invalidateQueries({ queryKey: ["notifications"] })); }}>
            <Bell />{!!notes?.unread && <span className="absolute right-1.5 top-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-[#c92a2a] px-1 text-[0.65rem] font-semibold text-white">{notes.unread}</span>}
          </Button>
          <Button variant="ghost" size="icon" className="hidden sm:inline-flex" aria-label={light ? "Use dark theme" : "Use light theme"} onClick={toggle}>{light ? <Moon /> : <Sun />}</Button>
          <Menu header={<><p className="font-medium">{me?.display_name}</p><p className="text-faint">{me?.email}</p></>}
            trigger={<button aria-label="Account menu" className="grid size-9 shrink-0 place-items-center rounded-full border border-line-strong bg-raised text-sm font-semibold text-gold-ink transition-colors hover:border-gold">{me?.display_name.slice(0, 1).toUpperCase()}</button>}
            items={[{ label: "Search", icon: <Search />, onSelect: () => setSearch(true) }, { label: "Settings", icon: <Settings />, onSelect: () => navigate("/settings") }, { label: "Public page", icon: <House />, onSelect: () => navigate("/welcome") }, { label: light ? "Dark theme" : "Light theme", icon: light ? <Moon /> : <Sun />, onSelect: toggle }, { label: "Sign out", icon: <LogOut />, onSelect: logout }]} />
        </header>
        {env === "sim" && (
          <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-0.5 bg-copper px-4 py-1 text-center text-[0.82rem] font-medium text-[#150d06]">
            <span className="flex items-center gap-2 font-semibold"><FlaskConical className="size-3.5" aria-hidden />SIMULATION MODE</span><span>Nothing here reaches Instagram.</span>
          </div>
        )}
        {emergency.on && <div role="status" className="shrink-0 bg-[#c92a2a] px-4 py-1.5 text-center text-sm font-medium text-white">The emergency stop is on. No automated message is being sent.</div>}
        <main id="main" tabIndex={-1} className={cn("relative min-h-0 flex-1 outline-none", full ? "overflow-hidden" : "overflow-y-auto")}>
          {full ? <Outlet key={env} /> : (
            <motion.div key={`${env}${pathname}`} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.32, ease: [0.2, 0.8, 0.2, 1] }} className="mx-auto w-full max-w-[84rem] px-4 py-6 sm:px-6 lg:px-8 lg:py-8"><Outlet /></motion.div>
          )}
        </main>
      </div>

      {search && <Suspense fallback={null}><Palette open={search} onOpenChange={setSearch} /></Suspense>}
      <Drawer open={bell} onOpenChange={setBell} title="Notifications">
        {notes?.items.length ? (
          <ul className="divide-y divide-line">
            {notes.items.map((n) => (
              <li key={n.id} className="space-y-1 p-4 text-sm">
                <div className="flex items-center gap-2"><Badge tone={n.level === "error" ? "bad" : "warn"}>{n.level === "error" ? "Problem" : "Check"}</Badge><span className="text-faint">{ago(n.created_at)}{n.count > 1 && `, ${n.count} times`}</span></div>
                <p className="font-medium">{n.title}</p><p className="break-words text-muted">{n.body}</p>
                {n.link && <Link to={n.link} onClick={() => setBell(false)} className="inline-block font-medium text-gold-ink underline underline-offset-2">Open</Link>}
              </li>
            ))}
          </ul>
        ) : <p className="p-6 text-sm text-muted">Nothing needs your attention. Problems with sending, tokens or permissions appear here.</p>}
      </Drawer>
    </div>
  );
}
