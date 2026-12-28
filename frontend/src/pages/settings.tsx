import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Copy, Palette, ShieldCheck, UserRound, Zap } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { useEmergencyStop } from "@/components/shell";
import { setMotion, setTheme, usePrefs, type Motion, type Theme } from "@/lib/prefs";
import { Button } from "@/components/ui/button";
import { Badge, Card, ErrorState, PageHeader, Segmented, SkeletonRows, Status } from "@/components/ui/display";
import { Chips, Field, Input, Select } from "@/components/ui/form";
import { Dialog, useConfirm } from "@/components/ui/overlay";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useUnsaved } from "@/lib/unsaved";
import type { AccountsResponse } from "@/lib/types";
import { ago, bytes, cn, when } from "@/lib/utils";

type Prefs = {
  opening_dm_mode: string; comment_polling: string; comment_poll_seconds: number; private_replies_per_hour: number; contact_comment_cooldown_minutes: number; max_starts_per_contact_per_day: number; stop_keywords: string[]; start_keywords: string[];
  retention_messages_days: number; retention_events_days: number; retention_analytics_days: number;
};
type SessionRow = { id: string; ip: string | null; user_agent: string | null; last_seen_at: string; current: boolean };

const Section = ({ title, text, children }: { title: string; text?: string; children: ReactNode }) => <Card className="space-y-5 p-5 sm:p-6"><div><h2 className="text-lg font-semibold">{title}</h2>{text && <p className="text-sm text-muted">{text}</p>}</div>{children}</Card>;

type Tab = "automation" | "account" | "appearance" | "safety";
const TABS: [Tab, string, ReactNode][] = [["automation", "Automation", <Zap />], ["account", "Your account", <UserRound />], ["appearance", "Appearance", <Palette />], ["safety", "Safety and backup", <ShieldCheck />]];

export function SettingsPage() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.some(([t]) => t === params.get("tab")) ? (params.get("tab") as Tab) : "automation";
  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid gap-6 *:min-w-0 lg:grid-cols-[13rem_minmax(0,48rem)] lg:gap-10">
        <div role="group" aria-label="Settings" className="flex h-fit flex-wrap gap-1 lg:sticky lg:top-0 lg:flex-col">{TABS.map(([t, label, icon]) => (
          <button key={t} type="button" aria-pressed={tab === t} onClick={() => setParams({ tab: t })} className={cn("relative flex h-10 shrink-0 items-center gap-3 rounded-lg px-3 text-sm transition-colors [&_svg]:size-4", tab === t ? "font-medium text-text [&_svg]:text-gold-ink" : "text-muted hover:text-text")}>
            {tab === t && <motion.span layoutId="settings-tab" className="absolute inset-0 rounded-lg border border-line-strong bg-raised" transition={{ type: "spring", stiffness: 480, damping: 40 }} />}<span className="relative flex items-center gap-3 whitespace-nowrap">{icon}{label}</span></button>))}</div>
        <div className="space-y-5">{tab === "automation" ? <AutomationSettings /> : tab === "account" ? <AccountSettings /> : tab === "appearance" ? <Appearance /> : <Safety />}</div>
      </div>
    </>
  );
}

function Appearance() {
  const { theme, motion: move } = usePrefs();
  return (
    <>
      <Section title="Theme" text="Kept in this browser."><Segmented<Theme> label="Theme" value={theme} onChange={setTheme} options={[{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }, { value: "system", label: "Same as the system" }]} /></Section>
      <Section title="Motion" text="Reduced motion turns off 3D scenes, travelling signals and page animations. Nothing you can do gets lost."><Segmented<Motion> label="Motion" value={move} onChange={setMotion} options={[{ value: "system", label: "Same as the system" }, { value: "full", label: "Full" }, { value: "reduced", label: "Reduced" }]} /></Section>
    </>
  );
}

const BACKUP = [["Windows", "backend\\.venv\\Scripts\\python.exe scripts\\backup.py"], ["Linux, macOS", "backend/.venv/bin/python scripts/backup.py"]];
function Safety() {
  const { env } = useSession();
  const stop = useEmergencyStop();
  const accounts = useQuery({ queryKey: ["accounts", env], queryFn: () => api<AccountsResponse>("/accounts") });
  const health = useQuery({ queryKey: ["health", env], queryFn: () => api<{ config: { encryption_key_version: number }; database: { migration: string; size_bytes: number } }>("/system/health") });
  return (
    <>
      <Section title="Emergency stop" text={`Holds back every automated message in ${env === "sim" ? "simulation" : "live mode"}. Waiting messages stay in the queue.`}><div className="flex flex-wrap items-center gap-3"><Badge tone={stop.on ? "bad" : "ok"}>{stop.on ? "Stopped" : "Automation can run"}</Badge><Button size="sm" variant={stop.on ? "primary" : "danger"} loading={stop.pending} onClick={stop.toggle}>{stop.on ? "Let it run again" : "Stop all automation"}</Button></div></Section>
      <Section title="Instagram connection" text={env === "sim" ? "The pretend account of the simulation." : "Checked with Instagram on a schedule."}>
        {accounts.error ? <ErrorState error={accounts.error} retry={accounts.refetch} /> : !accounts.data ? <SkeletonRows rows={2} /> : !accounts.data.items.length ? <p className="text-sm text-muted">No account is connected.</p> : <ul className="divide-y divide-line">{accounts.data.items.map((a) => <li key={a.id} className="flex flex-wrap items-center gap-3 py-2 text-sm"><span className="min-w-0 flex-1 truncate font-medium">@{a.username}</span><Status value={a.status} />{a.checklist.filter((c) => c.key.includes("token")).map((c) => <span key={c.key} className="w-full text-muted">{c.label}: {/^\d{4}-/.test(c.detail) ? when(c.detail) : c.detail}</span>)}</li>)}</ul>}
        <Button asChild size="sm"><Link to="/accounts">Open accounts</Link></Button></Section>
      <Section title="Encryption" text="Tokens, messages, comments, links and files are encrypted with AES-256-GCM before they reach the database. Instagram messages themselves are not end-to-end encrypted: Meta and this server process them.">
        {health.data && <p className="text-sm">Current key version: <span className="font-medium">{health.data.config.encryption_key_version}</span></p>}<p className="text-sm text-muted">The key lives only in the server settings. Without it a backup cannot be read, so keep a copy of it somewhere safe.</p></Section>
      <Section title="Backup" text="Backups are made on the server, not in the browser. Run this in the AutoBot folder:">
        {BACKUP.map(([system, command]) => <div key={system}><p className="mb-1.5 text-sm text-muted">{system}</p><div className="flex items-center gap-2"><code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-[10px] border border-line bg-bg px-3 py-2.5 text-[0.82rem]">{command}</code><Button size="icon" aria-label={`Copy the backup command for ${system}`} onClick={() => navigator.clipboard.writeText(command).then(() => toast.success("Copied."), () => toast.error("Copying is blocked by the browser."))}><Copy /></Button></div></div>)}
        {health.data && <p className="text-sm text-muted">The database holds {bytes(health.data.database.size_bytes)} now.</p>}</Section>
    </>
  );
}

function AutomationSettings() {
  const { env } = useSession();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["settings", env], queryFn: () => api<Prefs>("/settings"), staleTime: Infinity });
  const [v, setV] = useState<Prefs | null>(null);
  useEffect(() => { if (q.data) setV(q.data); }, [q.data]);
  const dirty = !!v && !!q.data && JSON.stringify(v) !== JSON.stringify(q.data);
  useUnsaved(dirty);
  const save = useMutation({ mutationFn: () => api<Prefs>("/settings", { method: "PUT", body: v }), onSuccess: (r) => { qc.setQueryData(["settings", env], r); toast.success("Settings saved."); }, onError: (e) => toast.error(e.message) });
  if (q.error) return <ErrorState error={q.error} retry={q.refetch} />;
  if (!v) return <SkeletonRows />;
  const set = (p: Partial<Prefs>) => setV({ ...v, ...p });
  const number = (key: keyof Prefs, label: string, min: number, max: number, hint?: string) => <Field label={label} hint={hint ?? `${min} to ${max}`}><Input type="number" required min={min} max={max} value={v[key] as number} onChange={(e) => set({ [key]: e.target.value === "" ? ("" as unknown as number) : Number(e.target.value) })} /></Field>;
  return (
    <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <p className="text-sm text-muted">These settings apply to {env === "sim" ? "simulation" : "live mode"} only.</p>
      <Section title="First DM">
        <Field label="Button in the first DM" hint="Meta's documentation only shows text for this message. Automatic tries a button and switches to text if Instagram refuses it."><Select value={v.opening_dm_mode} onChange={(x) => set({ opening_dm_mode: x })} options={[{ value: "auto", label: "Automatic" }, { value: "buttons", label: "Always a button" }, { value: "text", label: "Always text" }]} /></Field>
      </Section>
      <Section title="Finding comments" text="Meta only sends comment webhooks to apps with Advanced Access. Checking for comments uses the official API and works without it.">
        <div className="grid gap-5 sm:grid-cols-2"><Field label="Check for comments" hint="Automatic stops once webhooks arrive."><Select value={v.comment_polling} onChange={(x) => set({ comment_polling: x })} options={[{ value: "auto", label: "Automatic" }, { value: "on", label: "Always" }, { value: "off", label: "Never" }]} /></Field>{number("comment_poll_seconds", "Seconds between checks", 30, 3600)}</div>
      </Section>
      <Section title="Limits" text="Keeps your account below Instagram's own limits and stops one person from triggering endless messages.">
        <div className="grid gap-5 sm:grid-cols-2">{number("private_replies_per_hour", "First DMs per hour", 1, 750, "Instagram allows 750.")}{number("max_starts_per_contact_per_day", "Conversations per person per day", 1, 200)}{number("contact_comment_cooldown_minutes", "Default cooldown in minutes", 0, 10080, "Used when an automation has none.")}</div>
      </Section>
      <Section title="Opt-out words" text="Anyone who sends one of these is never messaged again until they opt back in.">
        <Field label="Stop"><Chips value={v.stop_keywords} onChange={(x) => x.length && set({ stop_keywords: x })} /></Field><Field label="Start again"><Chips value={v.start_keywords} onChange={(x) => set({ start_keywords: x })} /></Field>
      </Section>
      <Section title="Keep data for" text="Older data is deleted every day.">
        <div className="grid gap-5 sm:grid-cols-3">{number("retention_messages_days", "Messages (days)", 7, 3650)}{number("retention_events_days", "Webhooks and logs (days)", 3, 365)}{number("retention_analytics_days", "Analytics (days)", 30, 3650)}</div>
      </Section>
      <div className="flex justify-end"><Button type="submit" variant="primary" loading={save.isPending} disabled={!dirty}>Save settings</Button></div>
    </form>
  );
}

function AccountSettings() {
  const { me, reload } = useSession();
  const confirm = useConfirm();
  const [name, setName] = useState(me!.display_name);
  const [zone, setZone] = useState(me!.timezone);
  const [pw, setPw] = useState({ current_password: "", new_password: "", repeat: "" });
  const sessions = useQuery({ queryKey: ["auth-sessions"], queryFn: () => api<SessionRow[]>("/auth/sessions") });
  const profile = useMutation({ mutationFn: () => api("/auth/profile", { method: "PATCH", body: { display_name: name.trim(), timezone: zone } }), onSuccess: async () => { await reload(); toast.success("Profile saved."); }, onError: (e) => toast.error(e.message) });
  const password = useMutation({ mutationFn: () => api("/auth/password", { body: { current_password: pw.current_password, new_password: pw.new_password } }), onSuccess: () => { setPw({ current_password: "", new_password: "", repeat: "" }); void sessions.refetch(); toast.success("Password changed. Other devices were signed out."); }, onError: (e) => toast.error(e.message) });
  const end = useMutation({ mutationFn: (id: string) => api(`/auth/sessions/${id}`, { method: "DELETE" }), onSuccess: () => sessions.refetch(), onError: (e) => toast.error(e.message) });
  const all = useMutation({ mutationFn: () => api("/auth/logout-all", { method: "POST" }), onSuccess: () => reload(), onError: (e) => toast.error(e.message) });
  const zones = [...new Set([me!.timezone, "UTC", ...Intl.supportedValuesOf("timeZone")])].map((z) => ({ value: z, label: z.replaceAll("_", " ") }));
  const mismatch = pw.repeat && pw.repeat !== pw.new_password ? "The passwords do not match" : undefined;
  return (
    <>
      <Section title="Profile"><form className="space-y-5" onSubmit={(e) => { e.preventDefault(); profile.mutate(); }}>
        <div className="grid gap-5 sm:grid-cols-2"><Field label="Your name"><Input value={name} maxLength={120} required onChange={(e) => setName(e.target.value)} /></Field><Field label="Time zone" hint="Used for dates and daily statistics."><Select value={zone} onChange={setZone} options={zones} /></Field></div>
        <div className="flex justify-end"><Button type="submit" variant="primary" loading={profile.isPending} disabled={!name.trim() || (name === me!.display_name && zone === me!.timezone)}>Save profile</Button></div></form></Section>
      <TwoFactor />
      <Section title="Password"><form className="space-y-5" onSubmit={(e) => { e.preventDefault(); if (!mismatch) password.mutate(); }}>
        <Field label="Current password"><Input type="password" autoComplete="current-password" required value={pw.current_password} onChange={(e) => setPw({ ...pw, current_password: e.target.value })} /></Field>
        <div className="grid gap-5 sm:grid-cols-2"><Field label="New password" hint="At least 12 characters."><Input type="password" autoComplete="new-password" required minLength={12} value={pw.new_password} onChange={(e) => setPw({ ...pw, new_password: e.target.value })} /></Field><Field label="Repeat new password" error={mismatch}><Input type="password" autoComplete="new-password" required value={pw.repeat} onChange={(e) => setPw({ ...pw, repeat: e.target.value })} /></Field></div>
        <div className="flex justify-end"><Button type="submit" loading={password.isPending}>Change password</Button></div></form></Section>
      <Section title="Signed-in devices">{sessions.error ? <ErrorState error={sessions.error} retry={sessions.refetch} /> : <ul className="divide-y divide-line">{sessions.data?.map((s) => <li key={s.id} className="flex items-center gap-3 py-3 text-sm"><div className="min-w-0 flex-1"><p className="truncate font-medium">{device(s.user_agent)}</p><p className="text-muted">{s.ip}, active {ago(s.last_seen_at).toLowerCase()}</p></div>{s.current ? <Badge tone="ok">This device</Badge> : <Button size="sm" onClick={() => end.mutate(s.id)}>Sign out</Button>}</li>)}</ul>}
        <Button variant="danger" onClick={async () => { if (await confirm({ title: "Sign out everywhere?", body: "Every device, including this one, has to sign in again. Automations keep running.", confirm: "Sign out everywhere", danger: true })) all.mutate(); }}>Sign out everywhere</Button></Section>
    </>
  );
}

function device(ua: string | null) {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Windows/.test(ua) ? "Windows" : /Mac/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

function TwoFactor() {
  const { me, reload } = useSession();
  const [open, setOpen] = useState<"" | "on" | "off" | "codes">("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [busy, setBusy] = useState(false);
  const close = () => { setOpen(""); setPassword(""); setCode(""); setSetup(null); setCodes(null); setError(null); };
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      if (open === "on" && !setup) setSetup(await api("/auth/2fa/begin", { body: { password } }));
      else if (open === "on") { setCodes((await api<{ recovery_codes: string[] }>("/auth/2fa/enable", { body: { code: code.trim() } })).recovery_codes); await reload(); }
      else if (open === "codes") { setCodes((await api<{ recovery_codes: string[] }>("/auth/2fa/recovery-codes", { body: { password } })).recovery_codes); await reload(); }
      else { await api("/auth/2fa/disable", { body: { password } }); await reload(); toast.success("Two-factor sign-in is off."); close(); }
    } catch (x) { setError(x as Error); } finally { setBusy(false); }
  };
  return (
    <Section title="Two-factor sign-in" text="Asks for a code from an authenticator app when you sign in.">
      <div className="flex flex-wrap items-center gap-3">{me!.two_factor_enabled ? <><Badge tone="ok">On</Badge><span className="text-sm text-muted">{me!.recovery_codes_left} recovery codes left</span><Button size="sm" onClick={() => setOpen("codes")}>New recovery codes</Button><Button size="sm" variant="danger" onClick={() => setOpen("off")}>Turn off</Button></> : <><Badge tone="warn">Off</Badge><Button size="sm" variant="primary" onClick={() => setOpen("on")}>Turn on</Button></>}</div>
      <Dialog open={!!open} onOpenChange={(o) => !o && close()} title={codes ? "Save your recovery codes" : { on: "Turn on two-factor sign-in", off: "Turn off two-factor sign-in", codes: "New recovery codes", "": "" }[open]}>
        {codes ? <div className="space-y-4 text-sm"><p className="text-muted">Each code works once if you lose your phone. They are not shown again.</p><ul className="grid grid-cols-2 gap-2 rounded-lg bg-raised p-4 font-mono">{codes.map((c) => <li key={c}>{c}</li>)}</ul><div className="flex justify-end gap-2"><Button onClick={() => navigator.clipboard.writeText(codes.join("\n")).then(() => toast.success("Copied."), () => toast.error("Copying is blocked by the browser."))}>Copy</Button><Button variant="primary" onClick={close}>I saved them</Button></div></div> : (
          <form className="space-y-4" onSubmit={go}>{error && <ErrorState error={error} />}
            {setup ? <><p className="text-sm text-muted">Scan this with your authenticator app, then enter the code it shows.</p><img src={setup.qr} alt="QR code for your authenticator app" className="mx-auto w-48 rounded-lg bg-white" /><p className="break-all text-center font-mono text-sm">{setup.secret}</p><Field label="6-digit code"><Input autoFocus autoComplete="one-time-code" inputMode="numeric" value={code} onChange={(e) => setCode(e.target.value)} /></Field></> : <Field label="Your password"><Input type="password" autoFocus autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>}
            <div className="flex justify-end gap-2"><Button onClick={close}>Cancel</Button><Button type="submit" variant={open === "off" ? "solidDanger" : "primary"} loading={busy} disabled={setup ? code.trim().length < 6 : !password}>{open === "off" ? "Turn off" : setup ? "Turn on" : "Continue"}</Button></div></form>)}
      </Dialog>
    </Section>
  );
}
