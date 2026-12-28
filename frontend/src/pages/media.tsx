import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clapperboard, ExternalLink, Heart, MessageCircle, Plus, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Empty, ErrorState, Notice, PageHeader, Pager, Skeleton, SkeletonRows, Status, Thumb } from "@/components/ui/display";
import { Input, Select } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { AccountsResponse, Media, Paged } from "@/lib/types";
import { num, when } from "@/lib/utils";

type Detail = Media & { counts: Record<string, number>; keywords: { keyword: string; count: number }[] };
const kinds = [{ value: "", label: "Reels and posts" }, { value: "reels", label: "Reels" }, { value: "posts", label: "Posts" }];
const linkedOptions = [{ value: "", label: "Any automation" }, { value: "yes", label: "Has an automation" }, { value: "no", label: "No automation" }];
const sorts = [["newest", "Newest first"], ["oldest", "Oldest first"], ["likes", "Most likes"], ["comments", "Most comments"]].map(([value, label]) => ({ value, label }));

export function MediaPage() {
  const { env } = useSession();
  const qc = useQueryClient();
  const [f, setF] = useState({ q: "", kind: "", linked: "", sort: "newest", account: "", page: 1 });
  const [open, setOpen] = useState<Media | null>(null);
  const set = (p: Partial<typeof f>) => setF({ ...f, page: 1, ...p });
  const query = `q=${encodeURIComponent(f.q)}&kind=${f.kind}&linked=${f.linked}&sort=${f.sort}&page=${f.page}&page_size=24${f.account ? `&account_id=${f.account}` : ""}`;
  const list = useQuery({ queryKey: ["media", env, query], queryFn: () => api<Paged<Media>>(`/media?${query}`), placeholderData: (p) => p });
  const accounts = useQuery({ queryKey: ["accounts", env], queryFn: () => api<AccountsResponse>("/accounts") });
  const refresh = useMutation({ mutationFn: () => api("/media/refresh", { method: "POST" }), onSuccess: () => { void qc.invalidateQueries({ queryKey: ["media"] }); toast.success("Posts are up to date."); }, onError: (e) => toast.error(e.message) });
  const filtered = f.q || f.kind || f.linked || f.account;
  return (
    <>
      <PageHeader title="Reels & Posts" description="Choose a post to automate it or to see what its automation did."><Button loading={refresh.isPending} onClick={() => refresh.mutate()}><RefreshCw />Refresh</Button></PageHeader>
      <div className="mb-5 grid grid-cols-2 gap-2 lg:flex lg:flex-wrap">
        <Input type="search" aria-label="Search captions" placeholder="Search captions" value={f.q} onChange={(e) => set({ q: e.target.value })} className="col-span-2 lg:w-64" />
        <Select aria-label="Type" value={f.kind} onChange={(kind) => set({ kind })} options={kinds} className="lg:w-44" /><Select aria-label="Automation" value={f.linked} onChange={(linked) => set({ linked })} options={linkedOptions} className="lg:w-48" />
        <Select aria-label="Sort" value={f.sort} onChange={(sort) => set({ sort })} options={sorts} className="lg:w-44" />
        {(accounts.data?.items.length ?? 0) > 1 && <Select aria-label="Account" value={f.account} onChange={(account) => set({ account })} options={[{ value: "", label: "All accounts" }, ...accounts.data!.items.map((a) => ({ value: a.id, label: `@${a.username}` }))]} className="lg:w-44" />}
      </div>
      {list.error ? <ErrorState error={list.error} retry={list.refetch} /> : !list.data ? <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">{Array.from({ length: 10 }, (_, i) => <Skeleton key={i} className="aspect-[9/16] rounded-xl" />)}</div>
        : !list.data.items.length ? <Empty icon={<Clapperboard />} title={filtered ? "No post matches" : "No posts yet"} body={filtered ? "Try other filters." : accounts.data?.items.length ? "Refresh to load them from Instagram." : "Connect an Instagram account to load its posts."}>{!filtered && !accounts.data?.items.length && <Button asChild variant="primary"><Link to="/accounts">Connect Instagram</Link></Button>}</Empty> : (
          <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">{list.data.items.map((m) => (
            <li key={m.id}><button type="button" onClick={() => setOpen(m)} className="group block w-full overflow-hidden rounded-xl border border-line bg-card text-left transition-colors hover:border-gold/60">
              <span className="relative block"><Thumb src={m.thumbnail_url} label="" className="aspect-[4/5] w-full" />{m.missing_since && <Badge tone="warn" className="absolute left-2 top-2 bg-card">Not on Instagram</Badge>}</span>
              <span className="block space-y-2 p-3 text-sm"><span className="line-clamp-2 min-h-10">{m.caption || "No caption"}</span>
                <span className="flex items-center gap-3 text-xs text-muted"><span className="flex items-center gap-1"><Heart className="size-3.5" aria-label="Likes" />{num(m.like_count)}</span><span className="flex items-center gap-1"><MessageCircle className="size-3.5" aria-label="Comments" />{num(m.comments_count)}</span><span className="ml-auto">{m.is_reel ? "Reel" : "Post"}</span></span>
                <span className={m.automations.length ? "block truncate text-xs text-ok" : "block text-xs text-faint"}>{m.automations.length ? m.automations[0].name + (m.automations.length > 1 ? ` +${m.automations.length - 1}` : "") : "No automation"}</span></span>
            </button></li>))}</ul>)}
      {list.data && <Pager page={f.page} size={24} total={list.data.total} onPage={(page) => setF({ ...f, page })} />}
      <Drawer open={!!open} onOpenChange={(o) => !o && setOpen(null)} title={open?.is_reel ? "Reel" : "Post"}>{open && <MediaDetail media={open} />}</Drawer>
    </>
  );
}

function MediaDetail({ media }: { media: Media }) {
  const { env } = useSession();
  const q = useQuery({ queryKey: ["media", env, "detail", media.id], queryFn: () => api<Detail>(`/media/${media.id}/analytics`) });
  const c = q.data?.counts ?? {};
  const rows: [string, number][] = [["Comments detected", c.comment], ["Matched keywords", c.keyword_match], ["Opening DMs", c.opening_dm], ["Interactions", c.interaction], ["Followers verified", c.follower_verified], ["Resources sent", c.resource_sent], ["Link clicks (estimated)", c.link_click]].map(([l, n]) => [l as string, (n as number) ?? 0]);
  return (
    <div className="space-y-6 p-5">
      <div className="flex gap-4"><Thumb src={media.thumbnail_url} label="" className="aspect-[4/5] w-28 shrink-0 rounded-lg" /><div className="min-w-0 space-y-2 text-sm"><p className="line-clamp-5">{media.caption || "No caption"}</p><p className="text-muted">{when(media.published_at)}</p>{media.permalink && <a href={media.permalink} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1.5 font-medium text-gold-ink underline underline-offset-2">Open on Instagram<ExternalLink className="size-3.5" /></a>}</div></div>
      {media.missing_since && <Notice tone="warn">Instagram has not listed this post since {when(media.missing_since)}. It may be deleted or archived.</Notice>}
      <div className="space-y-2">{media.automations.map((a) => <Link key={a.id} to={`/automations/${a.id}`} className="flex items-center justify-between gap-3 rounded-lg border border-line p-3 text-sm hover:border-gold/60"><span className="truncate font-medium">{a.name}</span><Status value={a.status} /></Link>)}
        <Button asChild variant={media.automations.length ? "secondary" : "primary"} className="w-full"><Link to={`/automations/new?media=${media.ig_media_id}&account=${media.account_id}`}><Plus />Create an automation for this post</Link></Button></div>
      {q.error ? <ErrorState error={q.error} retry={q.refetch} /> : !q.data ? <SkeletonRows rows={3} /> : <>
        <section><h3 className="mb-2 font-semibold">VictorFlow results</h3><dl className="divide-y divide-line text-sm">{rows.map(([l, n]) => <div key={l} className="flex justify-between py-2"><dt className="text-muted">{l}</dt><dd className="font-medium tabular-nums">{num(n)}</dd></div>)}</dl></section>
        {q.data.keywords.length > 0 && <section><h3 className="mb-2 font-semibold">Keywords</h3><div className="flex flex-wrap gap-1.5">{q.data.keywords.map((k) => <Badge key={k.keyword}>{k.keyword}: {num(k.count)}</Badge>)}</div></section>}
        {q.data.insights && Object.keys(q.data.insights).length > 0 && <section><h3 className="mb-1 font-semibold">Instagram insights</h3><p className="mb-2 text-sm text-muted">Reported by Instagram. Can be up to 48 hours late.</p><dl className="divide-y divide-line text-sm">{Object.entries(q.data.insights).map(([k, v]) => <div key={k} className="flex justify-between py-2"><dt className="text-muted">{k[0].toUpperCase() + k.slice(1).replaceAll("_", " ")}</dt><dd className="font-medium tabular-nums">{num(v)}</dd></div>)}</dl></section>}
      </>}
    </div>
  );
}
