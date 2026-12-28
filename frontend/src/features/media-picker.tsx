import { useQuery } from "@tanstack/react-query";
import { Check, Heart, MessageCircle } from "lucide-react";
import { useState } from "react";
import { ErrorState, Pager, SkeletonRows, Thumb } from "@/components/ui/display";
import { Input } from "@/components/ui/form";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { Media, Paged } from "@/lib/types";
import { cn, num } from "@/lib/utils";

export function MediaPicker({ accountId, value, onChange }: { accountId: string; value: string[]; onChange: (ids: string[]) => void }) {
  const { env } = useSession();
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const media = useQuery({ queryKey: ["media", env, "picker", accountId, q, page], queryFn: () => api<Paged<Media>>(`/media?account_id=${accountId}&q=${encodeURIComponent(q)}&page=${page}&page_size=12`), placeholderData: (p) => p });
  if (media.error) return <ErrorState error={media.error} retry={media.refetch} />;
  return (
    <div>
      <div className="mb-3 flex items-center gap-3"><Input type="search" aria-label="Search posts" placeholder="Search captions" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} className="max-w-xs" /><span className="text-sm text-muted">{value.length} selected</span></div>
      {!media.data ? <SkeletonRows rows={2} className="h-40" /> : !media.data.items.length ? <p className="rounded-xl border border-dashed border-line-strong p-6 text-center text-sm text-muted">No posts found. Refresh them on the Reels & Posts page.</p> : (
        <ul className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 xl:grid-cols-6">{media.data.items.map((m) => {
          const on = value.includes(m.ig_media_id);
          return (
            <li key={m.id}><button type="button" aria-pressed={on} aria-label={m.caption || "Untitled post"} onClick={() => onChange(on ? value.filter((x) => x !== m.ig_media_id) : [...value, m.ig_media_id])}
              className={cn("relative block w-full overflow-hidden rounded-xl border-2 text-left", on ? "border-gold" : "border-transparent hover:border-line-strong")}>
              <Thumb src={m.thumbnail_url} label="" className="aspect-[9/14] w-full" />
              {on && <span className="absolute right-1.5 top-1.5 grid size-6 place-items-center rounded-full bg-gold text-on-gold"><Check className="size-4" /></span>}
              <span className="block space-y-1 bg-raised p-2 text-xs"><span className="line-clamp-2 min-h-8">{m.caption || "No caption"}</span><span className="flex gap-3 text-faint"><span className="flex items-center gap-1"><Heart className="size-3" />{num(m.like_count)}</span><span className="flex items-center gap-1"><MessageCircle className="size-3" />{num(m.comments_count)}</span></span></span>
            </button></li>);
        })}</ul>
      )}
      {media.data && <Pager page={page} size={12} total={media.data.total} onPage={setPage} />}
    </div>
  );
}
