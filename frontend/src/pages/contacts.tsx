import { useQuery } from "@tanstack/react-query";
import { Users } from "lucide-react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Badge, Empty, ErrorState, PageHeader, Pager, SkeletonRows, Status } from "@/components/ui/display";
import { Input, Select } from "@/components/ui/form";
import { Drawer } from "@/components/ui/overlay";
import { Avatar } from "@/features/preview";
import { ContactPanel } from "@/features/contact-panel";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { Contact, Paged } from "@/lib/types";
import { ago } from "@/lib/utils";

const FILTERS = [["", "Everyone"], ["FOLLOWING", "Following"], ["NOT_FOLLOWING", "Not following"], ["UNKNOWN", "Follow unknown"], ["opted_out", "Opted out"], ["blocked", "Blocked"], ["paused", "Automation paused"]].map(([value, label]) => ({ value, label }));

export function Contacts() {
  const { env } = useSession();
  const [params, setParams] = useSearchParams();
  const open = params.get("open");
  const [f, setF] = useState({ q: "", status: "", tag: "", page: 1 });
  const query = `q=${encodeURIComponent(f.q)}&status=${f.status}&tag=${encodeURIComponent(f.tag)}&page=${f.page}&page_size=25`;
  const list = useQuery({ queryKey: ["contacts", env, query], queryFn: () => api<Paged<Contact> & { tags: string[] }>(`/contacts?${query}`), refetchInterval: 15_000, placeholderData: (p) => p });
  return (
    <>
      <PageHeader title="Contacts" description="People who commented with a keyword or messaged you." />
      <div className="mb-4 flex flex-wrap gap-2"><Input type="search" aria-label="Search contacts" placeholder="Search name or tag" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value, page: 1 })} className="max-w-xs" /><Select aria-label="Status" value={f.status} onChange={(status) => setF({ ...f, status, page: 1 })} options={FILTERS} className="w-48" />
        {!!list.data?.tags.length && <Select aria-label="Tag" value={f.tag} onChange={(tag) => setF({ ...f, tag, page: 1 })} options={[{ value: "", label: "Any tag" }, ...list.data.tags.map((t) => ({ value: t, label: t }))]} className="w-44" />}</div>
      {list.error ? <ErrorState error={list.error} retry={list.refetch} /> : !list.data ? <SkeletonRows /> : !list.data.items.length ? <Empty icon={<Users />} title={f.q || f.status || f.tag ? "No contact matches" : "No contacts yet"} body={f.q || f.status || f.tag ? "Try other filters." : "The first person who triggers an automation or sends a message shows up here."} /> : (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-card">{list.data.items.map((c) => (
          <li key={c.id}><button type="button" onClick={() => setParams({ open: c.id })} className="flex w-full flex-wrap items-center gap-x-5 gap-y-2 p-4 text-left text-sm hover:bg-raised/50 sm:px-5">
            <Avatar name={c.username ?? "?"} className="size-9 text-sm" /><span className="min-w-0 flex-1 basis-44"><span className="block truncate font-medium">{c.username ?? "Unknown person"}</span><span className="block truncate text-muted">{c.automation ? `${c.automation.name}: ${c.automation.status}` : "No automation"}</span></span>
            <span className="flex flex-wrap gap-1.5">{c.tags.slice(0, 3).map((t) => <Badge key={t}>{t}</Badge>)}{c.opted_out && <Status value="opted_out" />}{c.blocked && <Badge tone="bad">Blocked</Badge>}{c.automation_paused && <Badge tone="warn">Paused</Badge>}<Status value={c.follow_status} /></span>
            <span className="text-muted sm:w-28 sm:text-right">{ago(c.last_user_message_at)}</span></button></li>))}</ul>)}
      {list.data && <Pager page={f.page} size={25} total={list.data.total} onPage={(page) => setF({ ...f, page })} />}
      <Drawer open={!!open} onOpenChange={(o) => !o && setParams({})} title="Contact">{open && <ContactPanel id={open} onGone={() => setParams({})} />}</Drawer>
    </>
  );
}
