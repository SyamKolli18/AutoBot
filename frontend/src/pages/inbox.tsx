import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Inbox, PanelRight, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Thread } from "@/components/messages";
import { Button } from "@/components/ui/button";
import { Card, Empty, ErrorState, PageHeader, Pager, SkeletonRows, Status } from "@/components/ui/display";
import { Input, Select, Textarea } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { Avatar } from "@/features/preview";
import { ContactPanel } from "@/features/contact-panel";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { ContactDetail, Conversation, Message, Paged } from "@/lib/types";
import { ago, cn, when } from "@/lib/utils";

type Page = Paged<Message> & { outgoing: { id: string; status: string; error: string | null; text: string; created_at: string }[] };
const FILTERS = [["", "All conversations"], ["unread", "Unread"], ["FOLLOWING", "Following"], ["NOT_FOLLOWING", "Not following"], ["UNKNOWN", "Follow unknown"], ["opted_out", "Opted out"], ["blocked", "Blocked"], ["paused", "Automation paused"]].map(([value, label]) => ({ value, label }));

export function InboxPage() {
  const { env } = useSession();
  const [params, setParams] = useSearchParams();
  const active = params.get("c");
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(1);
  const query = `q=${encodeURIComponent(q)}&status=${filter === "unread" ? "" : filter}&unread=${filter === "unread"}&page=${page}&page_size=25`;
  const list = useQuery({ queryKey: ["conversations", env, query], queryFn: () => api<Paged<Conversation>>(`/conversations?${query}`), refetchInterval: 6000, placeholderData: (p) => p });
  return (
    <>
      <div className={cn(active && "max-lg:hidden")}><PageHeader title="Inbox" description="Everything people sent and what AutoBot answered. Stored encrypted." /></div>
      <Card className="flex h-[calc(100dvh-16rem)] min-h-[30rem] overflow-hidden max-lg:h-[calc(100dvh-9rem)]">
        <div className={cn("flex w-full flex-col border-r border-line lg:w-80 lg:shrink-0", active && "max-lg:hidden")}>
          <div className="space-y-2 border-b border-line p-3"><Input type="search" aria-label="Search conversations" placeholder="Search name or tag" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /><Select aria-label="Filter" value={filter} onChange={(v) => { setFilter(v); setPage(1); }} options={FILTERS} /></div>
          <div className="min-h-0 flex-1 overflow-y-auto">{list.error ? <div className="p-3"><ErrorState error={list.error} retry={list.refetch} /></div> : !list.data ? <div className="p-3"><SkeletonRows /></div> : !list.data.items.length ? <p className="p-6 text-center text-sm text-muted">{q || filter ? "No conversation matches." : "Conversations appear here once someone messages you or an automation writes to them."}</p> : (
            <ul className="divide-y divide-line">{list.data.items.map((c) => (
              <li key={c.id}><button type="button" aria-current={c.id === active} onClick={() => setParams({ c: c.id })} className={cn("flex w-full items-center gap-3 px-4 py-3 text-left text-sm transition-colors", c.id === active ? "bg-raised" : "hover:bg-raised/60")}>
                <Avatar name={c.contact.username ?? "?"} className="size-9 text-sm" /><span className="min-w-0 flex-1 space-y-0.5"><span className="flex items-center gap-2"><span className={cn("min-w-0 flex-1 truncate", c.unread_count && "font-semibold")}>{c.contact.username ?? "Unknown person"}</span><span className="text-xs text-faint">{ago(c.last_message_at)}</span></span>
                <span className="flex items-center gap-2"><span className={cn("min-w-0 flex-1 truncate", c.unread_count ? "text-text" : "text-muted")}>{c.last_direction === "out" && "You: "}{c.preview}</span>{c.unread_count > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-gold px-1.5 text-xs font-semibold text-on-gold">{c.unread_count}</span>}</span></span>
              </button></li>))}</ul>)}</div>
          {list.data && <div className="px-3 pb-3"><Pager page={page} size={25} total={list.data.total} onPage={setPage} /></div>}
        </div>
        {active ? <Chat key={active} id={active} contactId={list.data?.items.find((c) => c.id === active)?.contact.id} onBack={() => setParams({})} /> : <div className="hidden flex-1 place-items-center p-8 lg:grid"><Empty icon={<Inbox />} title="Choose a conversation" body="Open one to read it, answer it or pause its automation." /></div>}
      </Card>
    </>
  );
}

function Chat({ id, contactId, onBack }: { id: string; contactId?: string; onBack: () => void }) {
  const { env } = useSession();
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [info, setInfo] = useState(false);
  const clientId = useRef(crypto.randomUUID());
  const q = useInfiniteQuery({ queryKey: ["messages", env, id], queryFn: ({ pageParam }) => api<Page & { contact_id?: string }>(`/conversations/${id}/messages?page=${pageParam}&page_size=40`), initialPageParam: 1, getNextPageParam: (l) => (l.page * l.page_size < l.total ? l.page + 1 : undefined), refetchInterval: 4000 });
  const first = q.data?.pages[0];
  const who = contactId ?? first?.contact_id;
  const contact = useQuery({ queryKey: ["contact", env, who], queryFn: () => api<ContactDetail>(`/contacts/${who}`), enabled: !!who, refetchInterval: 15_000 });
  const total = first?.total;
  useEffect(() => { if (total !== undefined) void api(`/conversations/${id}/read`, { method: "POST" }).then(() => qc.invalidateQueries({ queryKey: ["conversations"] })).catch(() => {}); }, [id, total, qc]);
  const reply = useMutation({
    mutationFn: () => api(`/conversations/${id}/reply`, { body: { text: text.trim(), client_id: clientId.current } }),
    onSuccess: () => { setText(""); clientId.current = crypto.randomUUID(); void qc.invalidateQueries({ queryKey: ["messages"] }); }, onError: (e) => toast.error(e.message),
  });
  const c = contact.data;
  const seen = new Set<string>();
  const messages = [...(q.data?.pages ?? [])].reverse().flatMap((p) => p.items).filter((m) => !seen.has(m.id) && seen.add(m.id));
  const tooLong = new TextEncoder().encode(text).length > 1000;
  const closed = c && (!c.window_open || c.opted_out || c.blocked);
  return (
    <div className="flex min-w-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-3 border-b border-line px-3 py-2.5 sm:px-4"><Button variant="ghost" size="iconSm" className="lg:hidden" aria-label="Back to conversations" onClick={onBack}><ArrowLeft /></Button><Avatar name={c?.username ?? "?"} className="size-9 text-sm" />
          <div className="min-w-0 flex-1"><p className="truncate font-semibold">{c?.username ?? "Unknown person"}</p><p className="truncate text-xs text-muted">{c?.automation ? <>{c.automation.name}: {c.automation.status}</> : "No automation yet"}</p></div>{c && <Status value={c.follow_status} />}
          <Button variant="ghost" size="iconSm" className="xl:hidden" aria-label="Contact details" onClick={() => setInfo(true)}><PanelRight /></Button></div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          {q.hasNextPage && <div className="text-center"><Button size="sm" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>Load older messages</Button></div>}
          {q.error ? <ErrorState error={q.error} retry={q.refetch} /> : !q.data ? <SkeletonRows /> : <Thread mine="out" messages={messages}>{first?.outgoing.map((o) => <div key={o.id} className="flex flex-col items-end gap-1"><p className="max-w-[82%] whitespace-pre-wrap break-words rounded-2xl border border-dashed border-line-strong px-3.5 py-2.5 text-sm text-muted">{o.text}</p><Status value={o.status} />{o.error && <span className="max-w-[82%] text-right text-xs text-bad-ink">{o.error}</span>}</div>)}</Thread>}
        </div>
        <form className="space-y-2 border-t border-line p-3" onSubmit={(e) => { e.preventDefault(); if (text.trim() && !tooLong) reply.mutate(); }}>
          {closed ? <p className="p-2 text-sm text-muted">{c.blocked ? "This person is blocked." : c.opted_out ? "This person opted out, so you cannot message them from here." : "Instagram only allows a reply within 24 hours of the person's last message. Wait until they write again."}</p> : <>
            <div className="flex items-end gap-2"><Textarea aria-label="Reply" placeholder="Write a reply" className="max-h-40 min-h-11 flex-1" rows={1} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.form?.requestSubmit(); } }} /><Button type="submit" variant="primary" size="icon" aria-label="Send reply" loading={reply.isPending} disabled={!text.trim() || tooLong}>{!reply.isPending && <Send />}</Button></div>
            <p className={cn("text-xs", tooLong ? "text-bad-ink" : "text-faint")}>{tooLong ? "This is longer than Instagram's limit of 1000 bytes." : c && <>You can reply until {when(c.window_expires_at)}. {!c.automation_paused && "Automation keeps running unless you pause it."}</>}</p></>}
        </form>
      </div>
      {who && <aside className="hidden w-80 shrink-0 overflow-y-auto border-l border-line xl:block"><ContactPanel id={who} inInbox onGone={onBack} /></aside>}
      <Drawer open={info} onOpenChange={setInfo} title="Contact">{who && <ContactPanel id={who} inInbox onGone={() => { setInfo(false); onBack(); }} />}</Drawer>
    </div>
  );
}
