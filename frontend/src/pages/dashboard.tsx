import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import { ChartNoAxesCombined, CircleCheck, CircleDashed, Clapperboard, Download, FlaskConical, Plus, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { ChartCard, Ranking } from "@/components/charts";
import { Count } from "@/components/count";
import { Funnel } from "@/components/funnel";
import { Button } from "@/components/ui/button";
import { Card, Empty, ErrorState, Notice, PageHeader, Segmented, Skeleton, Status, Thumb } from "@/components/ui/display";
import { Input } from "@/components/ui/form";
import { api, saveFile } from "@/lib/api";
import { toCsv } from "@/lib/csv";
import { useSession } from "@/lib/session";
import type { AccountsResponse, Paged } from "@/lib/types";
import { ago, day, num } from "@/lib/utils";

type Counts = Record<"comment" | "keyword_match" | "opening_dm" | "interaction" | "follower_verified" | "follower_converted" | "resource_sent" | "link_click" | "message_failed" | "message_blocked" | "verification_unknown" | "public_reply" | "execution_completed", number>;
type Summary = { counts: Counts; automations: { total: number; active: number }; pending_jobs: number; needs_review: number; rates: Record<"comment_to_dm" | "dm_to_verified" | "verified_to_resource" | "resource_to_click" | "conversion", number | null> };
type Top = { media: { ig_media_id: string; caption: string | null; thumbnail_url: string | null; matches: number; resources: number }[]; keywords: { keyword: string; matches: number; resources: number }[]; automations: { id: string; name: string; matches: number; resources: number }[] };

const RANGES = [["today", "Today"], ["yesterday", "Yesterday"], ["7d", "7 days"], ["30d", "30 days"], ["90d", "90 days"], ["custom", "Custom"]].map(([value, label]) => ({ value, label }));
const S = {
  matches: { key: "keyword_match", label: "Matched comments", color: "var(--chart-1)" }, dms: { key: "opening_dm", label: "Opening DMs", color: "var(--chart-2)" }, sent: { key: "resource_sent", label: "Resources sent", color: "var(--chart-3)" },
};

function useRange(initial = "7d") {
  const [range, setRange] = useState(initial);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const ready = range !== "custom" || (!!start && !!end && start <= end);
  const query = `range=${range}${range === "custom" ? `&start=${start}&end=${end}` : ""}`;
  const picker = (
    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
      <Segmented label="Date range" value={range} onChange={setRange} options={RANGES} />
      {range === "custom" && <><Input type="date" aria-label="Start date" value={start} max={end || undefined} onChange={(e) => setStart(e.target.value)} className="w-40" /><Input type="date" aria-label="End date" value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} className="w-40" /></>}
    </div>
  );
  return { query, ready, picker };
}

function useData<T>(path: string, query: string, ready = true, poll = 15_000) {
  const { env } = useSession();
  return useQuery({ queryKey: ["analytics", env, path, query], queryFn: () => api<T>(`/analytics/${path}?${query}`), enabled: ready, refetchInterval: poll, placeholderData: keepPreviousData });
}

const share = (n: number) => `${n}%`;
const Stat = ({ label, value, note, percent }: { label: string; value: number | null | undefined; note?: string; percent?: boolean }) => (
  <div className="bg-card p-4 sm:p-5"><dt className="text-sm text-muted">{label}</dt><dd className="mt-1.5 text-[1.75rem] font-semibold leading-none tracking-[-0.03em]"><Count value={value} format={percent ? share : undefined} /></dd>{note && <dd className="mt-2 text-xs text-faint">{note}</dd>}</div>
);
const Small = ({ label, value, note }: { label: string; value: number; note?: string }) => (
  <div className="flex items-baseline justify-between gap-3 py-2.5 text-sm"><dt className="min-w-0"><span className="text-muted">{label}</span>{note && <span className="block text-xs text-faint">{note}</span>}</dt><dd className="font-medium"><Count value={value} /></dd></div>
);

const FunnelCard = ({ c }: { c: Counts }) => (
  <Card className="p-5"><h2 className="font-semibold">From comment to link</h2><p className="mb-5 text-sm text-muted">How many people reached each step. Automations without a follow check skip the fourth step.</p>
    <Funnel steps={[["Matched comments", c.keyword_match], ["Opening DMs sent", c.opening_dm], ["People who replied", c.interaction], ["Followers verified", c.follower_verified], ["Resources sent", c.resource_sent]]} /></Card>
);

type Feed = Paged<{ id: string; automation: string; automation_id: string; contact: string | null; keyword: string | null; status: string; created_at: string }>;
/** The latest conversations. New ones slide in while the page is open. */
function Live() {
  const { env } = useSession();
  const q = useQuery({ queryKey: ["activity", env, "feed"], queryFn: () => api<Feed>("/activity/executions?page_size=7"), refetchInterval: 6000 });
  return (
    <Card className="flex min-w-0 flex-col p-5"><div className="mb-3 flex items-center justify-between gap-3"><h2 className="font-semibold">Recent conversations</h2><Link to="/activity" className="text-sm text-gold-ink hover:underline">All</Link></div>
      {q.data ? q.data.items.length ? (
        <ul className="-mx-2"><AnimatePresence initial={false}>{q.data.items.map((x) => (
          <motion.li key={x.id} layout initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0 }} transition={{ duration: 0.3 }} className="overflow-hidden">
            <Link to={`/automations/${x.automation_id}/flow?run=${x.id}`} title="Replay on the canvas" className="group flex items-center gap-3 rounded-lg px-2 py-2.5 text-sm transition-colors hover:bg-raised">
              <span className="min-w-0 flex-1"><span className="block truncate font-medium">{x.contact ?? "Unknown person"}{x.keyword && <span className="font-normal text-muted"> wrote {x.keyword}</span>}</span><span className="block truncate text-xs text-faint">{x.automation}, {ago(x.created_at)}</span></span><Status value={x.status} />
            </Link></motion.li>))}</AnimatePresence></ul>
      ) : <p className="py-6 text-center text-sm text-muted">No conversation yet.</p> : q.error ? <p className="text-sm text-muted">Could not load the conversations.</p> : <Skeleton className="h-52" />}
    </Card>
  );
}

type Health = { worker: { ok: boolean }; queue: { queued: number; lag_seconds: number }; database: { ok: boolean }; dead_letters: unknown[] };
function Now({ accounts }: { accounts: AccountsResponse["items"] }) {
  const { env } = useSession();
  const q = useQuery({ queryKey: ["health", env], queryFn: () => api<Health>("/system/health"), refetchInterval: 10_000 });
  const h = q.data;
  const rows: [string, boolean | null, string][] = [
    ["Instagram", accounts.length ? accounts.every((a) => a.status === "connected") : null, accounts.length ? accounts.map((a) => `@${a.username}${env === "sim" ? ", pretend" : ""}`).join(", ") : "Not connected"],
    ["Worker", h ? h.worker.ok : null, h ? (h.worker.ok ? "Running" : "Not running, so nothing is sent") : "Checking"],
    ["Queue", h ? h.queue.lag_seconds < 60 : null, h ? (h.queue.queued ? `${num(h.queue.queued)} waiting` : "Empty") : "Checking"],
    ["Failed jobs", h ? !h.dead_letters.length : null, h ? (h.dead_letters.length ? `${num(h.dead_letters.length)} need a look` : "None") : "Checking"],
  ];
  return (
    <Card className="p-5"><div className="mb-3 flex items-center justify-between gap-3"><h2 className="font-semibold">Right now</h2><Link to="/health" className="text-sm text-gold-ink hover:underline">Details</Link></div>
      <ul className="space-y-3">{rows.map(([label, ok, text]) => <li key={label} className="flex items-center gap-3 text-sm">{ok == null ? <CircleDashed className="size-4 shrink-0 text-faint" aria-hidden /> : ok ? <CircleCheck className="size-4 shrink-0 text-ok" aria-label="Fine" /> : <TriangleAlert className="size-4 shrink-0 text-warn" aria-label="Needs attention" />}<span className="w-24 shrink-0 text-muted">{label}</span><span className="min-w-0 truncate">{text}</span></li>)}</ul>
    </Card>
  );
}

export function Dashboard() {
  const { env, switchEnv, me } = useSession();
  const { query, ready, picker } = useRange();
  const summary = useData<Summary>("summary", query, ready);
  const series = useData<{ points: any[] }>("series", `${query}&bucket=day`, ready);
  const accounts = useQuery({ queryKey: ["accounts", env], queryFn: () => api<AccountsResponse>("/accounts") });
  const d = summary.data;
  const live = accounts.data?.items.filter((a) => a.status !== "disconnected") ?? [];
  const problem = live.find((a) => a.status !== "connected");
  const first = accounts.data && !live.length;
  return (
    <>
      <PageHeader title={`Welcome back, ${me?.display_name.split(" ")[0]}`} description="What your automations did in this period.">{picker}</PageHeader>
      <div className="space-y-5">
        {summary.error && <ErrorState error={summary.error} retry={summary.refetch} />}
        {problem && <Notice tone="bad" title={`@${problem.username} needs attention`} action={<Button asChild size="sm"><Link to="/accounts">Open accounts</Link></Button>}>{problem.status_reason ?? "The connection is not working."}</Notice>}
        {!!d?.needs_review && <Notice tone="warn" title="A message needs your review" action={<Button asChild size="sm"><Link to="/health">Review</Link></Button>}>Instagram never confirmed whether it was sent.</Notice>}
        {first && (
          <Empty icon={<FlaskConical />} title="Try it before you connect Instagram" body="Simulation mode runs the real engine against a pretend Instagram, so you can build and test everything now.">
            <Button variant="primary" onClick={() => switchEnv("sim")}><FlaskConical />Switch to simulation</Button><Button asChild><Link to="/accounts">Connect Instagram</Link></Button>
          </Empty>
        )}
        {d ? (
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-line bg-line shadow-card xl:grid-cols-4">
            <Stat label="Matched keywords" value={d.counts.keyword_match} note={`${num(d.counts.comment)} comments detected`} />
            <Stat label="Followers verified" value={d.counts.follower_verified} note="Confirmed by Instagram" />
            <Stat label="Resources sent" value={d.counts.resource_sent} note={`${num(d.counts.link_click)} tracked link clicks, estimated`} />
            <Stat label="Conversion rate" value={d.rates.conversion} percent note="Resources sent divided by matched keywords" />
          </dl>
        ) : !summary.error && <Skeleton className="h-32" />}
        <div className="grid gap-5 *:min-w-0 xl:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="space-y-5">
            {series.data ? <ChartCard title="Daily activity" rows={series.data.points} series={[S.matches, S.dms, S.sent]} height={272} /> : <Skeleton className="h-96" />}
            <div className="grid gap-5 *:min-w-0 lg:grid-cols-2">{d ? <FunnelCard c={d.counts} /> : <Skeleton className="h-80" />}
              {d ? <Card className="p-5"><h2 className="mb-2 font-semibold">More numbers</h2><dl className="divide-y divide-line">
                <Small label="Active automations" value={d.automations.active} note={`${num(d.automations.total)} in total`} /><Small label="Opening DMs sent" value={d.counts.opening_dm} /><Small label="User interactions" value={d.counts.interaction} />
                <Small label="New followers seen" value={d.counts.follower_converted} note="Inferred: not following, then following" /><Small label="Failed messages" value={d.counts.message_failed} note={`${num(d.counts.message_blocked)} blocked by policy`} />
                <Small label="Pending jobs" value={d.pending_jobs} note="Right now" /><Small label="Need review" value={d.needs_review} note="Right now" /></dl></Card> : <Skeleton className="h-80" />}</div>
          </div>
          <div className="grid content-start gap-5 *:min-w-0 md:max-xl:grid-cols-2">
            <Card className="p-5"><h2 className="mb-3 font-semibold">Quick actions</h2><div className="grid gap-2 [&>*]:justify-start"><Button asChild variant="primary"><Link to="/automations/new"><Plus />New automation</Link></Button>{env === "sim" ? <Button asChild><Link to="/simulator"><FlaskConical />Open the simulator</Link></Button> : <Button asChild><Link to="/media"><Clapperboard />Choose a Reel</Link></Button>}<Button asChild><Link to="/analytics"><ChartNoAxesCombined />Full analytics</Link></Button></div></Card>
            <Now accounts={live} />
            <div className="md:max-xl:col-span-2"><Live /></div>
          </div>
        </div>
      </div>
    </>
  );
}

const month = (v: string) => new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${v}T00:00:00Z`));

export function Analytics() {
  const { query, ready, picker } = useRange("30d");
  const summary = useData<Summary>("summary", query, ready);
  const daily = useData<{ points: any[] }>("series", `${query}&bucket=day`, ready);
  const weekly = useData<{ points: any[] }>("series", `${query}&bucket=week`, ready);
  const monthly = useData<{ points: any[] }>("series", "range=90d&bucket=month");
  const top = useData<Top>("top", query, ready);
  const { env } = useSession();
  const r = summary.data?.rates;
  const exportCsv = () => {
    const p = daily.data?.points ?? [], t = top.data;
    const cols: [string, string][] = [["comment", "Comments"], ["keyword_match", "Matched keywords"], ["opening_dm", "Opening DMs"], ["interaction", "Interactions"], ["follower_verified", "Followers verified"], ["resource_sent", "Resources sent"], ["link_click", "Link clicks (estimated)"]];
    const table = (title: string, rows: [string, number, number][]) => [[], [title, "Matches", "Resources sent"], ...rows];
    saveFile(`autobot-${env === "sim" ? "simulation" : "live"}-${p[0]?.date ?? "analytics"}-to-${p.at(-1)?.date ?? ""}.csv`, toCsv([[env === "sim" ? "Simulation data, not real Instagram activity" : "Live data"], ["Date", ...cols.map((c) => c[1])], ...p.map((x) => [x.date, ...cols.map((c) => x[c[0]] ?? 0)]),
      ...table("Keyword", (t?.keywords ?? []).map((k) => [k.keyword, k.matches, k.resources])), ...table("Reel or post", (t?.media ?? []).map((m) => [m.caption || m.ig_media_id, m.matches, m.resources])), ...table("Automation", (t?.automations ?? []).map((a) => [a.name, a.matches, a.resources]))]), "text/csv;charset=utf-8");
  };
  const rates = daily.data?.points.map((p) => ({ date: p.date, dm: p.opening_dm, verified: p.follower_verified, clicks: p.link_click })) ?? [];
  return (
    <>
      <PageHeader title="Analytics" description="Counted from events AutoBot recorded. Clicks and new followers are estimates.">{picker}<Button disabled={!daily.data || !top.data} onClick={exportCsv}><Download />Export CSV</Button></PageHeader>
      <div className="space-y-5">
        {summary.error && <ErrorState error={summary.error} retry={summary.refetch} />}
        {env === "sim" && <Notice title="These are simulated numbers">They come from the pretend Instagram. Your live analytics are kept apart.</Notice>}
        <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-line bg-line shadow-card xl:grid-cols-4">
          <Stat label="Comment to DM" percent value={r?.comment_to_dm} note="Opening DMs per detected comment" />
          <Stat label="DM to verified follower" percent value={r?.dm_to_verified} note="Confirmed follows per opening DM" />
          <Stat label="Verified to link" percent value={r?.verified_to_resource} note="Over 100% when some flows skip the follow check" />
          <Stat label="Link to click" percent value={r?.resource_to_click} note="Tracked links only, estimated" />
        </dl>
        <div className="grid gap-5 *:min-w-0 xl:grid-cols-[minmax(0,1fr)_24rem]">{daily.data ? <ChartCard title="Daily automation activity" rows={daily.data.points} series={[S.matches, S.dms, S.sent]} height={300} /> : <Skeleton className="h-96" />}
          {summary.data ? <FunnelCard c={summary.data.counts} /> : <Skeleton className="h-96" />}</div>
        <div className="grid gap-5 *:min-w-0 lg:grid-cols-2">
          {weekly.data ? <ChartCard title="Weekly engagement" note="Weeks start on Monday" kind="bar" rows={weekly.data.points} series={[{ key: "comment", label: "Comments", color: "var(--chart-1)" }, { key: "interaction", label: "Interactions", color: "var(--chart-2)" }]} formatX={(v) => day(v)} /> : <Skeleton className="h-80" />}
          {monthly.data ? <ChartCard title="Monthly performance" note="Last 90 days, so the first month can be partial" kind="bar" rows={monthly.data.points} series={[S.matches, S.sent]} formatX={month} /> : <Skeleton className="h-80" />}
        </div>
        <ChartCard title="Verification and clicks" rows={rates} series={[{ key: "dm", label: "Opening DMs", color: "var(--chart-2)" }, { key: "verified", label: "Followers verified", color: "var(--chart-1)" }, { key: "clicks", label: "Link clicks", color: "var(--chart-3)" }]} />
        <div className="grid gap-5 *:min-w-0 lg:grid-cols-3">
          <Ranking title="Top Reels and posts" empty="No matched comments yet" rows={(top.data?.media ?? []).map((m) => ({ key: m.ig_media_id, value: m.matches, extra: `matched, ${num(m.resources)} sent`, label: <span className="flex items-center gap-2.5"><Thumb src={m.thumbnail_url} label="" className="h-9 w-7 rounded" /><span className="truncate">{m.caption || "Untitled post"}</span></span> }))} />
          <Ranking title="Top keywords" empty="No matched keywords yet" rows={(top.data?.keywords ?? []).map((k) => ({ key: k.keyword, label: k.keyword, value: k.matches, extra: `matched, ${num(k.resources)} sent` }))} />
          <Ranking title="Top automations" empty="No automation has run yet" rows={(top.data?.automations ?? []).map((a) => ({ key: a.id, label: a.name, value: a.matches, extra: `matched, ${num(a.resources)} sent` }))} />
        </div>
      </div>
    </>
  );
}
