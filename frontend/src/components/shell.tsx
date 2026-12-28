import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Activity, AtSign, Bell, ChartNoAxesCombined, Clapperboard, FlaskConical, FolderDown, HeartPulse, Inbox, LayoutDashboard, LogOut, Menu as MenuIcon, Moon, OctagonX, Play, Settings, Sun, Users, Workflow, Zap } from "lucide-react";
import { Fragment, useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { ago, cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { Badge, Segmented } from "./ui/display";
import { Drawer, Menu, Tip, useConfirm } from "./ui/overlay";

export const Logo = ({ className = "size-8" }: { className?: string }) => <img src="/logo.svg" alt="" className={className} />;

const NAV: [string, string, ReactNode][] = [
  ["/", "Dashboard", <LayoutDashboard />], ["/automations", "Automations", <Zap />], ["/flow", "Flow Builder", <Workflow />], ["/accounts", "Instagram Accounts", <AtSign />], ["/media", "Reels & Posts", <Clapperboard />],
  ["/inbox", "Inbox", <Inbox />], ["/contacts", "Contacts", <Users />], ["/resources", "Resources", <FolderDown />], ["/analytics", "Analytics", <ChartNoAxesCombined />], ["/activity", "Activity Logs", <Activity />], ["/health", "System Health", <HeartPulse />], ["/settings", "Settings", <Settings />],
];

function Nav({ onNavigate, rail }: { onNavigate?: () => void; rail?: boolean }) {
  const item = ({ isActive }: { isActive: boolean }) => cn("flex h-10 shrink-0 items-center gap-3 rounded-lg px-3 text-sm transition-colors [&_svg]:size-[1.125rem] [&_svg]:shrink-0", isActive ? "bg-raised font-medium text-text [&_svg]:text-gold-ink" : "text-muted hover:bg-raised/60 hover:text-text");
  return (
    <nav aria-label="Main" className="flex flex-1 flex-col gap-0.5 overflow-y-auto p-3">
      {[...NAV, ["/simulator", "Simulator", <FlaskConical />] as const].map(([to, label, icon]) => {
        const link = <NavLink key={to} to={to} end={to === "/"} onClick={onNavigate} className={item} aria-label={rail ? label : undefined}>{icon}{!rail && label}</NavLink>;
        return <Fragment key={to}>{to === "/simulator" && <div className="my-3 border-t border-line" />}{rail ? <Tip text={label} side="right"><div>{link}</div></Tip> : link}</Fragment>;
      })}
    </nav>
  );
}

const Brand = () => (
  <Link to="/" className="flex items-center gap-3 px-5 py-5">
    <Logo className="size-9" />
    <span><span className="block font-display text-lg font-semibold leading-tight">VictorFlow</span><span className="block text-xs text-faint">Automate. Connect. Grow.</span></span>
  </Link>
);

export function useTheme() {
  const [light, setLight] = useState(document.documentElement.classList.contains("light"));
  const toggle = () => {
    const next = !light;
    document.documentElement.classList.toggle("light", next);
    localStorage.setItem("vf-theme", next ? "light" : "dark");
    setLight(next);
  };
  return { light, toggle };
}

type Notifications = { unread: number; emergency_stop: boolean; items: { id: string; level: string; title: string; body: string; link: string | null; count: number; read: boolean; created_at: string }[] };

export function useNotifications() {
  const { env } = useSession();
  return useQuery({ queryKey: ["notifications", env], queryFn: () => api<Notifications>("/notifications"), refetchInterval: 20_000 });
}

export function Shell() {
  const { me, env, switchEnv, reload } = useSession();
  const { light, toggle } = useTheme();
  const [nav, setNav] = useState(false);
  const [bell, setBell] = useState(false);
  const { data: notes } = useNotifications();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const stop = useMutation({
    mutationFn: (enabled: boolean) => api("/system/emergency-stop", { body: { enabled } }),
    onSuccess: (_, on) => { void qc.invalidateQueries(); toast[on ? "warning" : "success"](on ? "All automation is stopped." : "Automation is running again."); },
    onError: (e) => toast.error(e.message),
  });
  const toggleStop = async () => {
    if (notes?.emergency_stop) return stop.mutate(false);
    if (await confirm({ title: "Stop all automation?", body: `No ${env === "sim" ? "simulated " : ""}message, reply or link will be sent until you turn it back on. Messages that are waiting stay in the queue.`, confirm: "Stop everything", danger: true })) stop.mutate(true);
  };
  const logout = async () => { try { await api("/auth/logout", { method: "POST" }); } catch { /* the session is already gone */ } qc.clear(); await reload(); navigate("/"); };
  const full = /\/flow$/.test(pathname) && pathname !== "/flow";

  return (
    <div className="flex h-full">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[90] focus:rounded-lg focus:bg-gold focus:px-4 focus:py-2 focus:text-on-gold">Skip to content</a>
      <aside className={cn("hidden shrink-0 flex-col border-r border-line bg-sidebar lg:flex", full ? "w-[4.1rem]" : "w-60")}>{full ? <Link to="/" aria-label="VictorFlow dashboard" className="grid h-16 shrink-0 place-items-center"><Logo className="size-9" /></Link> : <Brand />}<Nav rail={full} /></aside>
      <Drawer open={nav} onOpenChange={setNav} title="Menu" side="left"><Nav onNavigate={() => setNav(false)} /></Drawer>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center gap-2 border-b border-line bg-sidebar px-3 sm:px-5">
          <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open menu" onClick={() => setNav(true)}><MenuIcon /></Button>
          <Segmented label="Environment" value={env} onChange={switchEnv} options={[{ value: "live", label: "Live" }, { value: "sim", label: "Simulation" }]} />
          <div className="flex-1" />
          <Tip text={notes?.emergency_stop ? "Let automation run again" : "Stop every automation now"}>
            <Button variant={notes?.emergency_stop ? "primary" : "danger"} size="sm" onClick={toggleStop} loading={stop.isPending} aria-label={notes?.emergency_stop ? "Resume automation" : "Emergency stop"}>
              {notes?.emergency_stop ? <Play /> : <OctagonX />}<span className="hidden sm:inline">{notes?.emergency_stop ? "Resume" : "Emergency stop"}</span>
            </Button>
          </Tip>
          <Button variant="ghost" size="icon" className="relative" aria-label={`Notifications, ${notes?.unread ?? 0} unread`} onClick={() => { setBell(true); if (notes?.unread) void api("/notifications/read", { method: "POST" }).then(() => qc.invalidateQueries({ queryKey: ["notifications"] })); }}>
            <Bell />{!!notes?.unread && <span className="absolute right-1.5 top-1.5 grid h-4 min-w-4 place-items-center rounded-full bg-[#c92a2a] px-1 text-[0.65rem] font-semibold text-white">{notes.unread}</span>}
          </Button>
          <Button variant="ghost" size="icon" className="hidden sm:inline-flex" aria-label={light ? "Use dark theme" : "Use light theme"} onClick={toggle}>{light ? <Moon /> : <Sun />}</Button>
          <Menu header={<><p className="font-medium">{me?.display_name}</p><p className="text-faint">{me?.email}</p></>}
            trigger={<button aria-label="Account menu" className="grid size-9 place-items-center rounded-full bg-raised font-display text-sm font-semibold text-gold-ink">{me?.display_name.slice(0, 1).toUpperCase()}</button>}
            items={[{ label: "Settings", icon: <Settings />, onSelect: () => navigate("/settings") }, { label: light ? "Dark theme" : "Light theme", icon: light ? <Moon /> : <Sun />, onSelect: toggle }, { label: "Sign out", icon: <LogOut />, onSelect: logout }]} />
        </header>
        {env === "sim" && (
          <div className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-0.5 bg-copper px-4 py-1.5 text-center text-sm font-medium text-[#150d06]">
            <span className="flex items-center gap-2 font-semibold"><FlaskConical className="size-4" aria-hidden />SIMULATION MODE</span><span>Nothing here reaches Instagram.</span>
          </div>
        )}
        {notes?.emergency_stop && <div role="status" className="shrink-0 bg-[#c92a2a] px-4 py-1.5 text-center text-sm font-medium text-white">The emergency stop is on. No automated message is being sent.</div>}
        <main id="main" tabIndex={-1} className={cn("min-h-0 flex-1 outline-none", full ? "overflow-hidden" : "overflow-y-auto")}>
          {full ? <Outlet key={env} /> : (
            <motion.div key={`${env}${pathname}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }} className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:py-8"><Outlet /></motion.div>
          )}
        </main>
      </div>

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
