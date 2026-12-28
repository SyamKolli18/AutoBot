import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CircleCheck, CircleX } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, ErrorState, Notice, PageHeader, SkeletonRows } from "@/components/ui/display";
import { useConfirm } from "@/components/ui/overlay";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { ago, bytes, num, plural, when } from "@/lib/utils";

type HealthData = {
  database: { ok: boolean; migration: string; size_bytes: number }; worker: { ok: boolean; items: { id: string; kind: string; last_seen_at: string; started_at: string }[] }; queue: Record<"queued" | "running" | "done" | "dead" | "lag_seconds", number>;
  config: { environment: string; public_base_url: string; meta_configured: boolean; graph_version: string; encryption_key_version: number; embedded_worker: boolean }; emergency_stop: boolean;
  dead_letters: { id: string; kind: string; error: string; created_at: string }[]; unclear_messages: { id: string; contact: string | null; purpose: string; op: string; error: string | null; created_at: string }[]; retries: { id: string; kind: string; attempt: number; error: string; delay_seconds: number; created_at: string }[];
};
const JOBS: Record<string, string> = { send_outbox: "Send a message", verify_follower: "Check a follow", process_event: "Process a webhook", resume_delay: "Continue after a delay", expire_wait: "Close an unanswered step", poll_comments: "Check for comments", sync_media: "Load posts", refresh_tokens: "Refresh the token", check_accounts: "Check the account", cleanup: "Delete old data" };
const job = (k: string) => JOBS[k] ?? k.replaceAll("_", " ");

export function Health() {
  const { env } = useSession();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const q = useQuery({ queryKey: ["health", env], queryFn: () => api<HealthData>("/system/health"), refetchInterval: 8000 });
  const act = useMutation({ mutationFn: (path: string) => api(path, { method: "POST" }), onSuccess: () => { void qc.invalidateQueries({ queryKey: ["health"] }); toast.success("Done."); }, onError: (e) => toast.error(e.message) });
  if (q.error) return <><PageHeader title="System Health" /><ErrorState error={q.error} retry={q.refetch} /></>;
  if (!q.data) return <><PageHeader title="System Health" /><SkeletonRows /></>;
  const h = q.data;
  const rows: [string, boolean, string][] = [
    ["Database", h.database.ok, `Connected, ${bytes(h.database.size_bytes)}, migration ${h.database.migration}`],
    ["Background worker", h.worker.ok, h.worker.ok ? `${h.worker.items.map((w) => (w.kind === "embedded" ? "Inside the web service" : "Dedicated worker")).filter((v, i, a) => a.indexOf(v) === i).join(" and ")}, last seen ${ago(h.worker.items[0]?.last_seen_at)}` : "No worker reported in the last minute, so nothing is being sent"],
    ["Queue", h.queue.lag_seconds < 60, `${plural(h.queue.queued, "job")} waiting, ${h.queue.running} running${h.queue.lag_seconds >= 60 ? `, ${plural(Math.round(h.queue.lag_seconds / 60), "minute")} behind` : ""}`],
    ["Meta app", h.config.meta_configured, h.config.meta_configured ? `Configured, Graph API ${h.config.graph_version}` : "Not configured. Simulation works without it."],
    ["Public address", h.config.public_base_url.startsWith("https://"), h.config.public_base_url],
  ];
  return (
    <>
      <PageHeader title="System Health" description="Updated every few seconds." />
      <div className="space-y-6">
        {h.unclear_messages.length > 0 && <Card className="p-5"><h2 className="font-semibold">Was this message sent?</h2><p className="mb-3 text-sm text-muted">Instagram did not confirm these. VictorFlow never sends them again on its own, because the person could get them twice. Look at the chat on Instagram, then answer here.</p>
          <ul className="divide-y divide-line">{h.unclear_messages.map((m) => <li key={m.id} className="flex flex-wrap items-center gap-3 py-3 text-sm"><div className="min-w-0 flex-1 basis-52"><p className="font-medium">{m.op === "public_reply" ? "Public reply" : "DM"} to {m.contact ?? "unknown person"}</p><p className="text-muted">{when(m.created_at)}{m.error && `. ${m.error}`}</p></div>
            <Button size="sm" onClick={() => act.mutate(`/system/unclear-messages/${m.id}/sent`)}>It was sent</Button><Button size="sm" onClick={async () => { if (await confirm({ title: "Send this message again?", body: "Only do this if you checked that it never arrived.", confirm: "Send again" })) act.mutate(`/system/unclear-messages/${m.id}/resend`); }}>Send again</Button><Button size="sm" variant="ghost" onClick={() => act.mutate(`/system/unclear-messages/${m.id}/dismiss`)}>Drop it</Button></li>)}</ul></Card>}
        <Card><ul className="divide-y divide-line">{rows.map(([label, ok, detail]) => <li key={label} className="flex items-center gap-4 p-4 text-sm sm:px-5">{ok ? <CircleCheck className="size-5 shrink-0 text-ok" aria-label="Working" /> : <CircleX className="size-5 shrink-0 text-bad-ink" aria-label="Needs attention" />}<span className="w-40 shrink-0 font-medium max-sm:w-28">{label}</span><span className="min-w-0 break-words text-muted">{detail}</span></li>)}</ul></Card>
        {!h.config.public_base_url.startsWith("https://") && env === "live" && <Notice tone="warn">Meta can only deliver webhooks to a public https:// address. This one works on your own computer.</Notice>}
        <Card className="p-5"><h2 className="font-semibold">Failed jobs</h2>{h.dead_letters.length ? <ul className="mt-2 divide-y divide-line">{h.dead_letters.map((d) => <li key={d.id} className="flex flex-wrap items-center gap-3 py-3 text-sm"><div className="min-w-0 flex-1 basis-52"><p className="font-medium">{job(d.kind)}</p><p className="break-words text-muted">{d.error}</p><p className="text-faint">{when(d.created_at)}</p></div><Button size="sm" onClick={() => act.mutate(`/system/dead-letters/${d.id}/retry`)}>Try again</Button><Button size="sm" variant="ghost" onClick={() => act.mutate(`/system/dead-letters/${d.id}/dismiss`)}>Dismiss</Button></li>)}</ul> : <p className="mt-1 text-sm text-muted">None. Jobs land here after every automatic retry failed.</p>}</Card>
        <Card className="p-5"><h2 className="font-semibold">Recent retries</h2>{h.retries.length ? <ul className="mt-2 divide-y divide-line">{h.retries.map((r) => <li key={r.id} className="py-3 text-sm"><p className="font-medium">{job(r.kind)}, attempt {num(r.attempt)}</p><p className="break-words text-muted">{r.error}</p><p className="text-faint">{when(r.created_at)}, tried again after {plural(Math.round(r.delay_seconds), "second")}</p></li>)}</ul> : <p className="mt-1 text-sm text-muted">No job needed a retry recently.</p>}</Card>
      </div>
    </>
  );
}
