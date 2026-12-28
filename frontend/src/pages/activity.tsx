import { useQuery } from "@tanstack/react-query";
import { Route } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Empty, ErrorState, PageHeader, Pager, Segmented, SkeletonRows, Status } from "@/components/ui/display";
import { Select } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { Catalog, FollowStatus, Paged } from "@/lib/types";
import { plural, when } from "@/lib/utils";

type Tab = "executions" | "comments" | "webhooks" | "audit";
type Run = { id: string; automation: string; automation_id: string; contact: string | null; keyword: string | null; status: string; status_reason: string | null; follow_status: FollowStatus; created_at: string };
const RUNS = [["", "Any status"], ["waiting", "Waiting"], ["completed", "Completed"], ["stopped", "Stopped"], ["failed", "Failed"], ["review", "Needs review"]].map(([value, label]) => ({ value, label }));
const OUTCOMES = [["", "Any result"], ["started", "Started"], ["no_match", "No match"], ["cooldown", "Cooldown"], ["opted_out", "Opted out"], ["blocked", "Blocked"], ["paused", "Paused"]].map(([value, label]) => ({ value, label }));
const KINDS: Record<string, string> = { comment: "Comment", message: "Message", postback: "Button tap", echo: "Sent message", read: "Read receipt" };
const words = (s: string) => { const t = s.replaceAll(/[._]/g, " "); return t[0].toUpperCase() + t.slice(1); };

export function ActivityPage() {
  const { env } = useSession();
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") as Tab) || "executions";
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(1);
  const [run, setRun] = useState<Run | null>(null);
  const path = tab === "audit" ? `/auth/audit?page=${page}` : `/activity/${tab}?page=${page}&page_size=25${tab === "executions" ? `&status=${filter}` : tab === "comments" ? `&outcome=${filter}` : ""}`;
  const q = useQuery({ queryKey: ["activity", env, path], queryFn: () => api<Paged<any>>(path), refetchInterval: 8000 });
  const row = (key: string, title: ReactNode, sub: ReactNode, right: ReactNode, at: string, onClick?: () => void) => {
    const body = <><span className="min-w-0 flex-1 basis-56"><span className="block truncate font-medium">{title}</span><span className="block break-words text-muted">{sub}</span></span><span className="flex gap-1.5">{right}</span><span className="text-muted sm:w-44 sm:text-right">{when(at)}</span></>;
    const style = "flex w-full flex-wrap items-center gap-x-5 gap-y-1.5 p-4 text-left text-sm sm:px-5";
    return <li key={key}>{onClick ? <button type="button" onClick={onClick} className={`${style} hover:bg-raised/50`}>{body}</button> : <div className={style}>{body}</div>}</li>;
  };
  const render = (x: any) =>
    tab === "executions" ? row(x.id, x.automation, <>{x.contact ?? "Unknown person"}{x.keyword && `, keyword “${x.keyword}”`}{x.status_reason && `. ${x.status_reason}`}</>, <>{x.follow_status && <Status value={x.follow_status} />}<Status value={x.status} /></>, x.created_at, () => setRun(x))
      : tab === "comments" ? row(x.id, x.text, <>{x.username ?? "Unknown person"}{x.detail && `. ${x.detail}`}{x.source === "poll" && ", found by checking for comments"}</>, <Status value={x.outcome} />, x.created_at)
        : tab === "webhooks" ? row(x.id, KINDS[x.kind] ?? words(x.kind), <>{x.detail}{x.duplicates > 0 && ` ${plural(x.duplicates, "repeated delivery", "repeated deliveries")} ignored.`}</>, <Status value={x.status} />, x.created_at)
          : row(x.id, words(x.action), [x.environment === "sim" ? "Simulation" : null, x.ip].filter(Boolean).join(", ") || "Server", null, x.created_at);
  return (
    <>
      <PageHeader title="Activity Logs" description="Each comment, conversation and delivery, and why it ended the way it did." />
      <div className="mb-4 flex flex-wrap gap-2"><Segmented<Tab> label="Log" value={tab} onChange={(t) => { setParams({ tab: t }); setFilter(""); setPage(1); }} options={[{ value: "executions", label: "Conversations" }, { value: "comments", label: "Comments" }, { value: "webhooks", label: "Webhooks" }, { value: "audit", label: "Owner actions" }]} />
        {(tab === "executions" || tab === "comments") && <Select aria-label="Filter" value={filter} onChange={(v) => { setFilter(v); setPage(1); }} options={tab === "executions" ? RUNS : OUTCOMES} className="w-44" />}</div>
      {q.error ? <ErrorState error={q.error} retry={q.refetch} /> : !q.data ? <SkeletonRows /> : !q.data.items.length ? <Empty title="Nothing here yet" body={filter ? "Nothing has this status." : "Entries appear as soon as something happens."} /> : <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card shadow-card">{q.data.items.map(render)}</ul>}
      {q.data && <Pager page={page} size={q.data.page_size} total={q.data.total} onPage={setPage} />}
      <Drawer open={!!run} onOpenChange={(o) => !o && setRun(null)} title="Conversation steps">{run && <Steps run={run} />}</Drawer>
    </>
  );
}

function Steps({ run }: { run: Run }) {
  const { env } = useSession();
  const catalog = useQuery({ queryKey: ["catalog"], queryFn: () => api<Catalog>("/automation-catalog"), staleTime: Infinity });
  const q = useQuery({ queryKey: ["execution", env, run.id], queryFn: () => api<{ status: string; status_reason: string | null; steps: { id: number; node_type: string; result: string; detail: string | null; created_at: string }[] }>(`/activity/executions/${run.id}`), refetchInterval: 5000 });
  if (q.error) return <div className="p-5"><ErrorState error={q.error} retry={q.refetch} /></div>;
  if (!q.data) return <div className="p-5"><SkeletonRows /></div>;
  return (
    <div className="space-y-5 p-5 text-sm"><div className="space-y-2"><p className="text-lg font-semibold">{run.automation}</p><p className="text-muted">{run.contact ?? "Unknown person"}, started {when(run.created_at)}</p><Status value={q.data.status} />{q.data.status_reason && <p className="text-warn">{q.data.status_reason}</p>}<Button asChild size="sm" className="!mt-4"><Link to={`/automations/${run.automation_id}/flow?run=${run.id}`}><Route />Replay on the canvas</Link></Button></div>
      <ol className="space-y-4 border-l border-line-strong pl-5">{q.data.steps.map((s) => <li key={s.id} className="relative"><span aria-hidden className="absolute -left-[1.6rem] top-1.5 size-2.5 rounded-full border-2 border-card bg-gold" /><p className="font-medium">{catalog.data?.nodes.find((n) => n.type === s.node_type)?.label ?? s.node_type}</p><p className="text-muted">{words(s.result)}{s.detail && `: ${s.detail}`}</p><p className="text-xs text-faint">{when(s.created_at)}</p></li>)}</ol></div>
  );
}
