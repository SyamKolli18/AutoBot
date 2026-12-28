import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, BellOff, BellRing, Download, Pause, Play, Trash2, X } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, ErrorState, SkeletonRows, Status } from "@/components/ui/display";
import { Input, Textarea } from "@/components/ui/form";
import { useConfirm } from "@/components/ui/overlay";
import { Avatar } from "@/features/preview";
import { api, download } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { ContactDetail } from "@/lib/types";
import { ago, when } from "@/lib/utils";

export function ContactPanel({ id, onGone, inInbox }: { id: string; onGone?: () => void; inInbox?: boolean }) {
  const { env } = useSession();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [tag, setTag] = useState("");
  const [note, setNote] = useState("");
  const q = useQuery({ queryKey: ["contact", env, id], queryFn: () => api<ContactDetail>(`/contacts/${id}`), refetchInterval: 15_000 });
  const refresh = () => { for (const k of ["contact", "contacts", "conversations"]) void qc.invalidateQueries({ queryKey: [k] }); };
  const act = useMutation({ mutationFn: (b: { action: string; value?: string }) => api(`/contacts/${id}/action`, { body: b }), onSuccess: refresh, onError: (e) => toast.error(e.message) });
  const erase = useMutation({ mutationFn: () => api(`/contacts/${id}`, { method: "DELETE" }), onSuccess: () => { onGone?.(); refresh(); toast.success("The contact and its messages were deleted."); }, onError: (e) => toast.error(e.message) });
  if (q.error) return <div className="p-5"><ErrorState error={q.error} retry={q.refetch} /></div>;
  if (!q.data) return <div className="p-5"><SkeletonRows rows={4} /></div>;
  const c = q.data;
  const toggle = (on: boolean, off: string, label: [string, string], icons: [React.ReactNode, React.ReactNode], ask?: { title: string; body: string }) => (
    <Button size="sm" onClick={async () => { if (on || !ask || (await confirm({ ...ask, confirm: label[0], danger: true }))) act.mutate({ action: on ? off.split("|")[1] : off.split("|")[0] }); }}>{on ? icons[1] : icons[0]}{on ? label[1] : label[0]}</Button>);
  return (
    <div className="space-y-6 p-5 text-sm">
      <div><Avatar name={c.username ?? c.name ?? "?"} className="mb-3 size-12 text-lg" /><h2 className="text-lg font-semibold">{c.name || c.username || "Unknown person"}</h2>{c.username && <a href={`https://www.instagram.com/${encodeURIComponent(c.username)}/`} target="_blank" rel="noreferrer noopener" className="text-muted hover:underline">@{c.username}</a>}
        <div className="mt-2 flex flex-wrap gap-1.5"><Status value={c.follow_status} />{c.opted_out && <Status value="opted_out" />}{c.blocked && <Badge tone="bad">Blocked</Badge>}{c.automation_paused && <Badge tone="warn">Automation paused</Badge>}</div></div>
      <dl className="space-y-2"><Line label="Follow checked">{ago(c.follow_checked_at)}</Line><Line label="Last answer">{ago(c.last_user_message_at)}</Line><Line label="Can message until">{c.window_open ? when(c.window_expires_at) : "Window closed"}</Line><Line label="First seen">{when(c.created_at)}</Line>{Object.entries(c.fields).map(([k, v]) => <Line key={k} label={k}>{v}</Line>)}</dl>
      <div className="flex flex-wrap gap-2">
        {toggle(c.automation_paused, "pause|resume", ["Pause automation", "Resume automation"], [<Pause />, <Play />])}
        {toggle(c.opted_out, "opt_out|opt_in", ["Opt out", "Undo opt-out"], [<BellOff />, <BellRing />], { title: "Opt this person out?", body: "Open conversations stop and no automation will message them." })}
        {toggle(c.blocked, "block|unblock", ["Block", "Unblock"], [<Ban />, <Ban />], { title: "Block this person?", body: "AutoBot ignores their comments and never messages them. This does not block them on Instagram." })}
      </div>
      <section><h3 className="mb-2 font-semibold">Tags</h3><div className="mb-2 flex flex-wrap gap-1.5">{c.tags.map((t) => <span key={t} className="inline-flex items-center gap-1 rounded-md bg-raised py-0.5 pl-2 pr-1">{t}<button type="button" aria-label={`Remove tag ${t}`} className="grid size-5 place-items-center text-faint hover:text-text" onClick={() => act.mutate({ action: "remove_tag", value: t })}><X className="size-3.5" /></button></span>)}</div>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (tag.trim()) { act.mutate({ action: "add_tag", value: tag }); setTag(""); } }}><Input aria-label="New tag" placeholder="Add a tag" value={tag} maxLength={60} onChange={(e) => setTag(e.target.value)} /><Button type="submit" disabled={!tag.trim()}>Add</Button></form></section>
      <section><h3 className="mb-2 font-semibold">Delivered resources</h3>{c.deliveries.length ? <ul className="space-y-2">{c.deliveries.map((d) => <li key={d.id} className="flex items-center justify-between gap-3"><span className="min-w-0 truncate">{d.resource}<span className="block text-faint">{when(d.sent_at)}</span></span><Status value={d.status} /></li>)}</ul> : <p className="text-muted">Nothing delivered yet.</p>}</section>
      <section><h3 className="mb-2 font-semibold">Follow checks</h3>{c.verifications.length ? <ul className="space-y-2">{c.verifications.slice(0, 6).map((v) => <li key={v.id} className="flex items-center justify-between gap-3"><span className="text-muted">{when(v.checked_at)}</span><Status value={v.result} /></li>)}</ul> : <p className="text-muted">Never checked.</p>}</section>
      <section><h3 className="mb-2 font-semibold">Notes</h3><ul className="mb-2 space-y-2">{c.notes.map((n) => <li key={n.id} className="flex items-start gap-2 rounded-lg bg-raised p-3"><p className="min-w-0 flex-1 whitespace-pre-wrap break-words">{n.body}<span className="block text-xs text-faint">{when(n.created_at)}</span></p><button type="button" aria-label="Delete note" className="text-faint hover:text-text" onClick={() => act.mutate({ action: "delete_note", value: n.id })}><X className="size-4" /></button></li>)}</ul>
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (note.trim()) { act.mutate({ action: "add_note", value: note }); setNote(""); } }}><Textarea aria-label="New note" placeholder="Only you see notes" className="min-h-16" value={note} maxLength={2000} onChange={(e) => setNote(e.target.value)} /><Button type="submit" size="sm" disabled={!note.trim()}>Add note</Button></form></section>
      <div className="flex flex-wrap gap-2 border-t border-line pt-5">{!inInbox && c.conversation_id && <Button asChild size="sm"><Link to={`/inbox?c=${c.conversation_id}`}>Open conversation</Link></Button>}
        <Button size="sm" onClick={async () => { try { download(`contact-${c.username ?? c.id}.json`, await api(`/contacts/${id}/export`)); } catch (e) { toast.error((e as Error).message); } }}><Download />Export data</Button>
        <Button size="sm" variant="danger" loading={erase.isPending} onClick={async () => { if (await confirm({ title: "Delete this contact?", body: "Deletes the person's messages, comments, notes and delivery history from AutoBot. This cannot be undone.", confirm: "Delete contact", danger: true })) erase.mutate(); }}><Trash2 />Delete</Button></div>
    </div>
  );
}
const Line = ({ label, children }: { label: string; children: React.ReactNode }) => <div className="flex justify-between gap-4"><dt className="text-muted">{label}</dt><dd className="min-w-0 break-words text-right">{children}</dd></div>;
