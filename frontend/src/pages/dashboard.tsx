import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { FlaskConical, Plus } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { ChartCard, Ranking } from "@/components/charts";
import { Button } from "@/components/ui/button";
import { Card, Empty, ErrorState, Notice, PageHeader, Segmented, Skeleton, Thumb } from "@/components/ui/display";
import { Input } from "@/components/ui/form";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { AccountsResponse } from "@/lib/types";
import { day, num, pct } from "@/lib/utils";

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

const Stat = ({ label, value, note }: { label: string; value: string; note?: string }) => (
  <div className="bg-card p-4"><dt className="text-sm text-muted">{label}</dt><dd className="mt-1 font-display text-2xl font-semibold tabular-nums">{value}</dd>{note && <p className="text-xs text-faint">{note}</p>}</div>
);

function Funnel({ c }: { c: Counts }) {
  const steps: [string, number][] = [["Matched comments", c.keyword_match], ["Opening DMs sent", c.opening_dm], ["People who replied", c.interaction], ["Followers verified", c.follower_verified], ["Resources sent", c.resource_sent]];
  const max = Math.max(1, ...steps.map((s) => s[1]));
  return (
    <Card className="p-5">
      <h2 className="font-semibold">From comment to link</h2>
      <p className="mb-5 text-sm text-muted">How many people reached each step. Automations without a follow check skip the fourth step.</p>
      <ol className="space-y-3">{steps.map(([label, n], i) => (
        <li key={label} className="grid grid-cols-[9.5rem_1fr_auto] items-center gap-3 text-sm">
          <span className="text-muted">{label}</span>
          <div className="h-7 rounded-md bg-raised"><div className="h-full rounded-md bg-[var(--chart-1)] transition-[width] duration-300" style={{ width: `${(100 * n) / max}%`, opacity: 1 - i * 0.13 }} /></div>
          <span className="w-10 text-right font-medium tabular-nums">{num(n)}</span>
        </li>))}</ol>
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
  return (
    <>
      <PageHeader title={`Welcome back, ${me?.display_name.split(" ")[0]}`} description="What your automations did in this period.">{picker}</PageHeader>
      <div className="space-y-6">
        {summary.error && <ErrorState error={summary.error} retry={summary.refetch} />}
        {problem && <Notice tone="bad" title={`@${problem.username} needs attention`} action={<Button asChild size="sm"><Link to="/accounts">Open accounts</Link></Button>}>{problem.status_reason ?? "The connection is not working."}</Notice>}
        {!!d?.needs_review && <Notice tone="warn" title="A message needs your review" action={<Button asChild size="sm"><Link to="/health">Review</Link></Button>}>Instagram never confirmed whether it was sent.</Notice>}
        {accounts.data && !live.length && (
          <Empty icon={<FlaskConical />} title="Try it before you connect Instagram" body="Simulation mode runs the real engine against a pretend Instagram, so you can build and test everything now.">
            <Button variant="primary" onClick={() => switchEnv("sim")}><FlaskConical />Switch to simulation</Button><Button asChild><Link to="/accounts">Connect Instagram</Link></Button>
          </Empty>
        )}
        {d ? (
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-line bg-line md:grid-cols-3 xl:grid-cols-6 [&>div:last-child]:col-span-2 md:[&>div:last-child]:col-span-3 xl:[&>div:last-child]:col-span-6">
            <Stat label="Active automations" value={num(d.automations.active)} note={`${num(d.automations.total)} in total`} />
            <Stat label="Comments detected" value={num(d.counts.comment)} />
            <Stat label="Matched keywords" value={num(d.counts.keyword_match)} />
            <Stat label="Opening DMs sent" value={num(d.counts.opening_dm)} />
            <Stat label="User interactions" value={num(d.counts.interaction)} />
            <Stat label="Followers verified" value={num(d.counts.follower_verified)} />
            <Stat label="New followers seen" value={num(d.counts.follower_converted)} note="Inferred: not following, then following" />
            <Stat label="Resources sent" value={num(d.counts.resource_sent)} />
            <Stat label="Link clicks" value={num(d.counts.link_click)} note="Tracked links only, estimated" />
            <Stat label="Failed messages" value={num(d.counts.message_failed)} note={`${num(d.counts.message_blocked)} blocked by policy`} />
            <Stat label="Pending jobs" value={num(d.pending_jobs)} note="Right now" />
            <Stat label="Need review" value={num(d.needs_review)} note="Right now" />
            <Stat label="Conversion rate" value={pct(d.rates.conversion)} note="Resources sent divided by matched keywords" />
          </dl>
        ) : <Skeleton className="h-72" />}
        <div className="grid gap-6 xl:grid-cols-[3fr_2fr]">
          {series.data ? <ChartCard title="Daily activity" rows={series.data.points} series={[S.matches, S.dms, S.sent]} /> : <Skeleton className="h-80" />}
          {d ? <Funnel c={d.counts} /> : <Skeleton className="h-80" />}
        </div>
        <div className="flex flex-wrap gap-2"><Button asChild variant="primary"><Link to="/automations/new"><Plus />New automation</Link></Button><Button asChild><Link to="/analytics">Full analytics</Link></Button></div>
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
  const r = summary.data?.rates;
  const rates = daily.data?.points.map((p) => ({ date: p.date, dm: p.opening_dm, verified: p.follower_verified, clicks: p.link_click })) ?? [];
  return (
    <>
      <PageHeader title="Analytics" description="Counted from events VictorFlow recorded. Clicks and new followers are estimates.">{picker}</PageHeader>
      <div className="space-y-6">
        {summary.error && <ErrorState error={summary.error} retry={summary.refetch} />}
        <dl className="grid grid-cols-1 gap-px overflow-hidden rounded-2xl border border-line bg-line sm:grid-cols-2 xl:grid-cols-4">
          <Stat label="Comment to DM" value={pct(r?.comment_to_dm)} note="Opening DMs per detected comment" />
          <Stat label="DM to verified follower" value={pct(r?.dm_to_verified)} note="Confirmed follows per opening DM" />
          <Stat label="Verified to link" value={pct(r?.verified_to_resource)} note="Over 100% when some flows skip the follow check" />
          <Stat label="Link to click" value={pct(r?.resource_to_click)} note="Tracked links only, estimated" />
        </dl>
        {daily.data ? <ChartCard title="Daily automation activity" rows={daily.data.points} series={[S.matches, S.dms, S.sent]} height={300} /> : <Skeleton className="h-96" />}
        <div className="grid gap-6 lg:grid-cols-2">
          {weekly.data ? <ChartCard title="Weekly engagement" note="Weeks start on Monday" kind="bar" rows={weekly.data.points} series={[{ key: "comment", label: "Comments", color: "var(--chart-1)" }, { key: "interaction", label: "Interactions", color: "var(--chart-2)" }]} formatX={(v) => day(v)} /> : <Skeleton className="h-80" />}
          {monthly.data ? <ChartCard title="Monthly performance" note="Last 90 days, so the first month can be partial" kind="bar" rows={monthly.data.points} series={[S.matches, S.sent]} formatX={month} /> : <Skeleton className="h-80" />}
        </div>
        <ChartCard title="Verification and clicks" rows={rates} series={[{ key: "dm", label: "Opening DMs", color: "var(--chart-2)" }, { key: "verified", label: "Followers verified", color: "var(--chart-1)" }, { key: "clicks", label: "Link clicks", color: "var(--chart-3)" }]} />
        <div className="grid gap-6 lg:grid-cols-3">
          <Ranking title="Top Reels and posts" empty="No matched comments yet" rows={(top.data?.media ?? []).map((m) => ({ key: m.ig_media_id, value: m.matches, extra: `matched, ${num(m.resources)} sent`, label: <span className="flex items-center gap-2.5"><Thumb src={m.thumbnail_url} label="" className="h-9 w-7 rounded" /><span className="truncate">{m.caption || "Untitled post"}</span></span> }))} />
          <Ranking title="Top keywords" empty="No matched keywords yet" rows={(top.data?.keywords ?? []).map((k) => ({ key: k.keyword, label: k.keyword, value: k.matches, extra: `matched, ${num(k.resources)} sent` }))} />
          <Ranking title="Top automations" empty="No automation has run yet" rows={(top.data?.automations ?? []).map((a) => ({ key: a.id, label: a.name, value: a.matches, extra: `matched, ${num(a.resources)} sent` }))} />
        </div>
      </div>
    </>
  );
}
