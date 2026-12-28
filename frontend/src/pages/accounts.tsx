import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AtSign, CircleCheck, CircleHelp, CircleX, Copy, Ellipsis, KeyRound, Pause, Play, RefreshCw, TriangleAlert, Unplug, Webhook } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Card, Empty, ErrorState, Notice, PageHeader, SkeletonRows, Status } from "@/components/ui/display";
import { Field, Input, Switch } from "@/components/ui/form";
import { Dialog, Menu } from "@/components/ui/overlay";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { Account, AccountsResponse, Check } from "@/lib/types";
import { cn, num, when } from "@/lib/utils";

const icons = { ok: <CircleCheck className="text-ok" aria-label="Ready" />, warn: <TriangleAlert className="text-warn" aria-label="Check" />, fail: <CircleX className="text-bad-ink" aria-label="Problem" />, unknown: <CircleHelp className="text-faint" aria-label="Unknown" /> };
const readable = (c: Check) => (/^\d{4}-\d\d-\d\dT/.test(c.detail) ? when(c.detail) : c.detail);

function CopyRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center gap-3 py-2.5 text-sm"><span className="w-44 shrink-0 text-muted max-sm:hidden">{label}</span><div className="min-w-0 flex-1"><p className="text-muted sm:hidden">{label}</p><code className="block truncate text-[0.8rem]">{value}</code></div>
      <Button variant="ghost" size="iconSm" aria-label={`Copy ${label}`} onClick={() => navigator.clipboard.writeText(value).then(() => toast.success("Copied."), () => toast.error("Copying is blocked by the browser. Select the text instead."))}><Copy /></Button></div>
  );
}

export function Accounts() {
  const { env, switchEnv } = useSession();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [tokenOpen, setTokenOpen] = useState(false);
  const [leaving, setLeaving] = useState<Account | null>(null);
  const q = useQuery({ queryKey: ["accounts", env], queryFn: () => api<AccountsResponse>("/accounts"), refetchInterval: 30_000 });
  const connectError = params.get("connect_error");
  useEffect(() => { if (params.get("connected")) { toast.success("Instagram is connected."); setParams({}, { replace: true }); } }, [params, setParams]);
  const refresh = () => qc.invalidateQueries({ queryKey: ["accounts"] });
  const connect = useMutation({ mutationFn: () => api<{ url: string }>("/oauth/instagram/start", { method: "POST" }), onSuccess: (r) => window.location.assign(r.url), onError: (e) => toast.error(e.message) });
  const act = useMutation({
    mutationFn: ({ a, action }: { a: Account; action: string }) => (action === "pause" || action === "resume" ? api(`/accounts/${a.id}`, { method: "PATCH", body: { paused: action === "pause" } }) : api(`/accounts/${a.id}/${action}`, { method: "POST" })),
    onSuccess: (_, v) => toast.success({ pause: "Automation is paused for this account.", resume: "Automation is running for this account.", check: "Connection checked.", "refresh-token": "Token refresh finished. See the checklist.", subscribe: "Webhooks are subscribed." }[v.action]!),
    onError: (e) => toast.error(e.message), onSettled: refresh,
  });
  const app = q.data?.app;
  const sim = env === "sim";
  return (
    <>
      <PageHeader title="Instagram Accounts" description="Uses the official Instagram API with Instagram Login. VictorFlow never asks for your Instagram password.">
        {!sim && <><Button onClick={() => setTokenOpen(true)}><KeyRound />Use a token</Button><Button variant="primary" loading={connect.isPending} disabled={!app?.configured} onClick={() => connect.mutate()}><AtSign />Connect Instagram</Button></>}
      </PageHeader>
      <div className="space-y-6">
        {connectError && <Notice tone="bad" title="Instagram was not connected" action={<Button size="sm" onClick={() => setParams({}, { replace: true })}>Dismiss</Button>}>{connectError}</Notice>}
        {sim && <Notice title="This is the simulated account" action={<Button size="sm" onClick={() => switchEnv("live")}>Switch to live</Button>}>Switch to live to connect a real one.</Notice>}
        {!sim && app && !app.configured && <Notice tone="warn" title="Your Meta app is not set up yet">Add META_APP_ID, META_APP_SECRET and META_WEBHOOK_VERIFY_TOKEN to the server settings and restart. The steps are in docs/META_SETUP_GUIDE.md. Until then you can build and test everything in simulation.</Notice>}
        {q.error ? <ErrorState error={q.error} retry={q.refetch} /> : !q.data ? <SkeletonRows className="h-64" rows={1} /> : !q.data.items.length ? <Empty icon={<AtSign />} title="No account connected" body="You need an Instagram professional account (Business or Creator) that you own or manage." /> : q.data.items.map((a) => (
          <Card key={a.id}>
            <div className="flex flex-wrap items-center gap-4 border-b border-line p-5">
              {a.profile_picture_url ? <img src={a.profile_picture_url} alt="" referrerPolicy="no-referrer" className="size-12 rounded-full" /> : <span className="grid size-12 place-items-center rounded-full bg-raised font-display text-lg font-semibold text-gold-ink">{a.username[0]?.toUpperCase()}</span>}
              <div className="min-w-0 flex-1"><p className="flex flex-wrap items-center gap-2 text-lg font-semibold">@{a.username}<Status value={a.status} />{a.paused && <Badge tone="warn">Automation paused</Badge>}</p><p className="text-sm text-muted">{[a.name, a.account_type?.replace("_", " ").toLowerCase().replace(/^./, (c) => c.toUpperCase()), a.followers_count != null && `${num(a.followers_count)} followers`].filter(Boolean).join(", ")}</p></div>
              <div className="flex gap-2">
                <Button size="sm" onClick={() => act.mutate({ a, action: a.paused ? "resume" : "pause" })}>{a.paused ? <Play /> : <Pause />}{a.paused ? "Resume" : "Pause"}</Button>
                {!sim && a.status !== "disconnected" && <Menu trigger={<Button variant="ghost" size="iconSm" aria-label={`More actions for ${a.username}`}><Ellipsis /></Button>} items={[
                  { label: "Check the connection", icon: <RefreshCw />, onSelect: () => act.mutate({ a, action: "check" }) }, { label: "Refresh the token", icon: <KeyRound />, onSelect: () => act.mutate({ a, action: "refresh-token" }) },
                  { label: "Subscribe webhooks", icon: <Webhook />, onSelect: () => act.mutate({ a, action: "subscribe" }) }, { label: "Disconnect", icon: <Unplug />, danger: true, onSelect: () => setLeaving(a) }]} />}
                {!sim && a.status === "disconnected" && <Button size="sm" variant="danger" onClick={() => setLeaving(a)}>Erase data</Button>}
              </div>
            </div>
            <ul className="grid gap-x-8 p-5 sm:grid-cols-2">{a.checklist.map((c) => (
              <li key={c.key} className="flex gap-3 py-2 text-sm [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0">{icons[c.state]}<div className="min-w-0"><p className="font-medium">{c.label}</p><p className="break-words text-muted">{readable(c)}</p></div></li>))}</ul>
          </Card>))}
        {!sim && app && (
          <Card className="p-5"><h2 className="font-semibold">Addresses for the Meta App Dashboard</h2><p className="mb-2 text-sm text-muted">Copy these exactly. Graph API {app.graph_version}. Verify token: {app.verify_token_set ? "set on the server" : "not set yet"}.</p>
            {!app.https && <Notice tone="warn">These use your local address. Meta needs a public https:// address, so set PUBLIC_BASE_URL after you deploy.</Notice>}
            <div className={cn("divide-y divide-line", !app.https && "mt-3")}><CopyRow label="OAuth redirect URL" value={app.redirect_uri} /><CopyRow label="Webhook callback URL" value={app.webhook_url} /><CopyRow label="Deauthorize callback URL" value={app.deauthorize_url} /><CopyRow label="Data deletion URL" value={app.data_deletion_url} /><CopyRow label="Privacy policy URL" value={app.privacy_url} /></div>
          </Card>)}
        {sim && <Button asChild variant="primary"><Link to="/simulator">Open the simulator</Link></Button>}
      </div>
      <TokenDialog open={tokenOpen} onOpenChange={setTokenOpen} onDone={refresh} />
      <DisconnectDialog account={leaving} onClose={() => setLeaving(null)} />
    </>
  );
}

function TokenDialog({ open, onOpenChange, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; onDone: () => void }) {
  const [token, setToken] = useState("");
  const save = useMutation({
    mutationFn: () => api<{ warning: string | null }>("/accounts/connect-token", { body: { token: token.trim() } }),
    onSuccess: (r) => { setToken(""); onOpenChange(false); onDone(); if (r.warning) toast.warning(r.warning); else toast.success("Instagram is connected."); },
  });
  return (
    <Dialog open={open} onOpenChange={(o) => { setToken(""); save.reset(); onOpenChange(o); }} title="Connect with a token" description="In the Meta App Dashboard, open Instagram, then API setup with Instagram login, and generate a token for your account.">
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {save.error && <ErrorState error={save.error} />}
        <Field label="Access token" hint="It is checked with Instagram, then stored encrypted. It is never shown again."><Input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} /></Field>
        <div className="flex justify-end gap-2"><Button onClick={() => onOpenChange(false)}>Cancel</Button><Button type="submit" variant="primary" loading={save.isPending} disabled={token.trim().length < 20}>Connect</Button></div>
      </form>
    </Dialog>
  );
}

function DisconnectDialog({ account, onClose }: { account: Account | null; onClose: () => void }) {
  const qc = useQueryClient();
  const [erase, setErase] = useState(false);
  useEffect(() => setErase(account?.status === "disconnected"), [account]);
  const go = useMutation({ mutationFn: () => api(`/accounts/${account!.id}?erase=${erase}`, { method: "DELETE" }), onSuccess: () => { void qc.invalidateQueries(); toast.success(erase ? "The account and its data were erased." : "Instagram is disconnected."); onClose(); }, onError: (e) => toast.error(e.message) });
  return (
    <Dialog open={!!account} onOpenChange={(o) => !o && onClose()} title={account?.status === "disconnected" ? `Erase @${account?.username}?` : `Disconnect @${account?.username}?`} description="The stored token is deleted and its automations stop.">
      <div className="space-y-5"><Switch label="Also erase its data" hint="Deletes automations, contacts, messages and analytics of this account. This cannot be undone." checked={erase} onChange={setErase} disabled={account?.status === "disconnected"} />
        <div className="flex justify-end gap-2"><Button onClick={onClose}>Cancel</Button><Button variant="solidDanger" loading={go.isPending} onClick={() => go.mutate()}>{erase ? "Erase everything" : "Disconnect"}</Button></div></div>
    </Dialog>
  );
}
