import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import { CalendarClock, CopyPlus, Download, Ellipsis, FlaskConical, LayoutGrid, Pause, PencilLine, Play, Plus, Rows3, Trash2, Upload, Workflow, Zap } from "lucide-react";
import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Empty, ErrorState, PageHeader, Segmented, SkeletonRows, Status } from "@/components/ui/display";
import { Input } from "@/components/ui/form";
import { Menu, useConfirm } from "@/components/ui/overlay";
import { ScheduleDialog } from "@/features/schedule-dialog";
import { usePublish, useTest } from "@/features/automation-actions";
import { api, download } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { AccountsResponse, Automation } from "@/lib/types";
import { ago, cn, num, plural, when } from "@/lib/utils";

export const editPath = (a: Pick<Automation, "id" | "has_wizard">) => (a.has_wizard ? `/automations/${a.id}` : `/automations/${a.id}/flow`);

export function triggerText(a: Automation) {
  const t = a.trigger;
  const source = { "trigger.comment": "Comment", "trigger.dm_keyword": "DM", "trigger.story_reply": "Story reply", "trigger.manual": "Manual test", "trigger.postback": "Button tap", "trigger.quick_reply": "Quick reply" }[t.type ?? ""] ?? "No trigger";
  const place = t.type !== "trigger.comment" ? "" : t.media_scope === "selected" ? ` on ${plural(t.media_ids.length, "post")}` : t.media_scope === "future" ? " on future posts" : " on every post";
  return `${source}${place}`;
}

export function Automations() {
  const { env } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [view, setView] = useState(() => localStorage.getItem("vf-view") ?? "list");
  const pick = (v: string) => { setView(v); localStorage.setItem("vf-view", v); };
  const [planning, setPlanning] = useState<Automation | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const list = useQuery({ queryKey: ["automations", env, q, status], queryFn: () => api<{ items: Automation[] }>(`/automations?q=${encodeURIComponent(q)}&status=${status}`), refetchInterval: 15_000, placeholderData: (p) => p });
  const accounts = useQuery({ queryKey: ["accounts", env], queryFn: () => api<AccountsResponse>("/accounts") });
  const refresh = () => qc.invalidateQueries({ queryKey: ["automations"] });
  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: string }) => api(`/automations/${id}${action === "delete" ? "" : `/${action}`}`, { method: action === "delete" ? "DELETE" : "POST" }),
    onSuccess: (_, v) => { void refresh(); toast.success({ pause: "Automation paused.", resume: "Automation is active again.", duplicate: "A draft copy was created.", delete: "Automation deleted." }[v.action]!); }, onError: (e) => toast.error(e.message),
  });
  const publish = usePublish();
  const test = useTest();
  const importFile = async (f?: File) => {
    if (!f) return;
    try {
      const a = await api<Automation>("/automations/import", { body: { account_id: accounts.data?.items[0]?.id, data: JSON.parse(await f.text()) } });
      toast.success("Imported as a draft.");
      navigate(editPath(a));
    } catch (e) { toast.error(e instanceof SyntaxError ? "This file is not valid JSON." : (e as Error).message); }
  };
  const remove = async (a: Automation) => {
    if (await confirm({ title: `Delete “${a.name}”?`, body: "Open conversations stop at once. Analytics and delivery history stay.", confirm: "Delete automation", danger: true })) act.mutate({ id: a.id, action: "delete" });
  };
  const menu = (a: Automation) => [
    { label: "Edit", icon: <PencilLine />, onSelect: () => navigate(editPath(a)) }, { label: "Open in flow builder", icon: <Workflow />, onSelect: () => navigate(`/automations/${a.id}/flow`) },
    { label: "Test in simulator", icon: <FlaskConical />, onSelect: () => test.mutate(a.id) }, { label: "Duplicate", icon: <CopyPlus />, onSelect: () => act.mutate({ id: a.id, action: "duplicate" }) },
    { label: "Schedule", icon: <CalendarClock />, onSelect: () => setPlanning(a) },
    { label: "Export as JSON", icon: <Download />, onSelect: async () => { try { download(`${a.name.replace(/[^\w-]+/g, "-")}.json`, await api(`/automations/${a.id}/export`)); } catch (e) { toast.error((e as Error).message); } } },
    { label: "Delete", icon: <Trash2 />, danger: true, onSelect: () => void remove(a) }];
  const items = list.data?.items ?? [];
  const noAccount = accounts.data && !accounts.data.items.length;
  return (
    <>
      <PageHeader title="Automations" description="When two match the same comment, the lower priority number wins.">
        <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => { void importFile(e.target.files?.[0]); e.target.value = ""; }} />
        <Button onClick={() => file.current?.click()} disabled={!accounts.data?.items.length}><Upload />Import</Button>
        <Button asChild variant="primary"><Link to="/automations/new"><Plus />New automation</Link></Button>
      </PageHeader>
      <div className="mb-4 flex flex-wrap gap-2"><Input type="search" aria-label="Search automations" placeholder="Search by name" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs" />
        <Segmented label="Status" value={status} onChange={setStatus} options={[{ value: "", label: "All" }, { value: "active", label: "Active" }, { value: "paused", label: "Paused" }, { value: "draft", label: "Drafts" }]} />
        <div role="group" aria-label="View" className="ml-auto flex gap-0.5 rounded-[11px] border border-line bg-card p-[3px] max-sm:hidden">{([["list", "List view", <Rows3 />], ["grid", "Card view", <LayoutGrid />]] as const).map(([v, label, icon]) => <button key={v} type="button" aria-label={label} aria-pressed={view === v} onClick={() => pick(v)} className={cn("grid size-8 place-items-center rounded-lg border transition-colors [&_svg]:size-4", view === v ? "border-line-strong bg-raised text-text" : "border-transparent text-muted hover:text-text")}>{icon}</button>)}</div></div>
      {list.error ? <ErrorState error={list.error} retry={list.refetch} /> : !list.data ? <SkeletonRows className="h-20" /> : !items.length ? (
        q || status ? <Empty title="No automation matches" body="Try another name or status." /> :
          <Empty icon={<Zap />} title="No automations yet" body={noAccount ? "Connect an Instagram account first, or switch to simulation to try everything out." : "Start from a template. It takes a few minutes and you can test it before it goes live."}>
            {noAccount ? <Button asChild variant="primary"><Link to="/accounts">Connect Instagram</Link></Button> : <Button asChild variant="primary"><Link to="/automations/new"><Plus />New automation</Link></Button>}
          </Empty>
      ) : (
        <motion.ul layout="position" className={view === "grid" ? "grid gap-4 md:grid-cols-2 2xl:grid-cols-3" : "divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card shadow-card"}>
          <AnimatePresence initial={false} mode="popLayout">{items.map((a) => {
            const grid = view === "grid";
            return (
              <motion.li key={a.id} layout="position" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.24 }} className={cn("p-4 sm:px-5", grid ? "flex flex-col gap-4 rounded-2xl border border-line bg-card shadow-card" : "flex flex-wrap items-center gap-x-6 gap-y-3")}>
                <div className={cn("min-w-0", !grid && "flex-1 basis-60")}>
                  <div className="flex flex-wrap items-center gap-2"><Link to={editPath(a)} className="truncate font-medium hover:underline">{a.name}</Link><Status value={a.status} />{a.schedule && <Badge tone="warn" icon={<CalendarClock />}>{a.schedule === "waiting" ? "Not started yet" : "Ended"}</Badge>}</div>
                  <p className="mt-0.5 text-sm text-muted">{triggerText(a)}, priority {a.priority}</p>
                  {(a.starts_at || a.ends_at) && <p className="text-sm text-muted">{[a.starts_at && `From ${when(a.starts_at)}`, a.ends_at && `${a.starts_at ? "until" : "Until"} ${when(a.ends_at)}`].filter(Boolean).join(" ")}</p>}
                  {a.pause_reason && a.status === "paused" && <p className="text-sm text-warn">{a.pause_reason}</p>}
                </div>
                <div className={cn("flex flex-wrap gap-1", !grid && "max-w-64")}>{a.trigger.match === "any" ? <Badge>Any text</Badge> : a.trigger.keywords.slice(0, 4).map((k) => <Badge key={k}>{k}</Badge>)}{a.trigger.keywords.length > 4 && <Badge>+{a.trigger.keywords.length - 4}</Badge>}</div>
                <div className={cn("text-sm text-muted", grid ? "mt-auto" : "sm:w-44")}>
                  <p><span className="font-medium tabular-nums text-text">{num(a.runs)}</span> runs, <span className="font-medium tabular-nums text-text">{num(a.delivered)}</span> delivered</p>
                  <span aria-hidden className="my-1.5 block h-1 overflow-hidden rounded-full bg-raised"><motion.span className="block h-full rounded-full bg-gold" initial={{ width: 0 }} animate={{ width: `${a.runs ? Math.min(100, (100 * (a.delivered ?? 0)) / a.runs) : 0}%` }} transition={{ duration: 0.6, ease: [0.2, 0.8, 0.2, 1] }} /></span>
                  <p className="text-xs">Last run: {ago(a.last_run_at)}</p>
                </div>
                <div className={cn("flex gap-1", grid && "justify-between border-t border-line pt-3")}>
                  {a.status === "active" ? <Button size="sm" onClick={() => act.mutate({ id: a.id, action: "pause" })}><Pause />Pause</Button> : a.status === "paused" ? <Button size="sm" onClick={() => act.mutate({ id: a.id, action: "resume" })}><Play />Resume</Button> : <Button size="sm" onClick={() => publish.mutate(a.id)}><Play />Publish</Button>}
                  <Menu trigger={<Button variant="ghost" size="iconSm" aria-label={`More actions for ${a.name}`}><Ellipsis /></Button>} items={menu(a)} />
                </div>
              </motion.li>
            );
          })}</AnimatePresence>
        </motion.ul>
      )}
      {planning && <ScheduleDialog automation={planning} onClose={() => setPlanning(null)} />}
    </>
  );
}

export function FlowIndex() {
  const { env } = useSession();
  const list = useQuery({ queryKey: ["automations", env, "", ""], queryFn: () => api<{ items: Automation[] }>("/automations") });
  return (
    <>
      <PageHeader title="Flow Builder" description="Open an automation on the canvas, or start with an empty one."><Button asChild variant="primary"><Link to="/automations/new?blank=1"><Plus />Blank flow</Link></Button></PageHeader>
      {list.error ? <ErrorState error={list.error} retry={list.refetch} /> : !list.data ? <SkeletonRows /> : !list.data.items.length ? <Empty icon={<Workflow />} title="Nothing to open yet" body="Every automation can be edited as a flow, including the ones made with a template." /> : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{list.data.items.map((a) => (
          <li key={a.id}><Link to={`/automations/${a.id}/flow`} className="block h-full rounded-2xl border border-line bg-card p-5 transition-colors hover:border-gold/60">
            <div className="flex items-start justify-between gap-3"><span className="font-medium">{a.name}</span><Status value={a.status} /></div><p className="mt-1 text-sm text-muted">{triggerText(a)}</p><p className="mt-4 text-sm text-faint">Edited {ago(a.updated_at)}</p></Link></li>))}</ul>
      )}
    </>
  );
}
