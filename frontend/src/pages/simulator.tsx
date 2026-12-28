import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Heart, MessageCircle, Play, Plus, RotateCcw, Send, Server, UserPlus, Users } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Thread } from "@/components/messages";
import { Button } from "@/components/ui/button";
import { Badge, Card, Empty, ErrorState, Notice, PageHeader, SkeletonRows, Status, Thumb } from "@/components/ui/display";
import { Input, Select, Switch } from "@/components/ui/form";
import { Dialog, useConfirm } from "@/components/ui/overlay";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import type { FollowStatus, Message } from "@/lib/types";
import { clock, cn, plural, when } from "@/lib/utils";

type State = {
  account: { id: string; username: string; status: string }; people: { igsid: string; username: string; name: string; follows: boolean }[]; current: string; media: { id: string; caption: string | null; thumbnail_url: string | null }[];
  messages: Message[]; comments: { id: string; media_id: string; text: string; outcome: string; detail: string | null; public_reply: string | null; created_at: string }[];
  executions: { id: string; status: string; status_reason: string | null; follow_status: FollowStatus; resource_sent_at: string | null; created_at: string }[]; fault: { name: string; remaining?: number | null }; clock_offset: number; now: string;
  contact: { id: string; follow_status: FollowStatus; last_user_message_at: string | null } | null; pending_jobs: { id: string; kind: string; status: string; run_at: string; last_error: string | null }[]; manual: { id: string; name: string }[];
};
type Act = { type: string; igsid?: string; text?: string; media_id?: string; payload?: string; follows?: boolean; fault?: string; seconds?: number };

const FAULTS = [["none", "No problem"], ["follow_unavailable", "Follow status unavailable"], ["api_timeout", "Instagram does not answer"], ["rate_limit", "Rate limit reached"], ["expired_token", "Access token expired"], ["resource_send_failure", "Sending the resource fails"], ["ambiguous_send", "Send without confirmation"], ["buttons_rejected", "Buttons are refused"], ["crash", "Server crashes while sending"]].map(([value, label]) => ({ value, label }));
const JOBS: Record<string, string> = { send_outbox: "Send a message", verify_follower: "Check the follow", process_event: "Process a webhook", resume_delay: "Continue after a delay" };

export function Simulator() {
  const { env, switchEnv } = useSession();
  if (env !== "sim") return <Empty title="The simulator needs simulation mode" body="Simulation has its own database tables and a pretend Instagram. Your live data is not touched."><Button variant="primary" onClick={() => switchEnv("sim")}>Switch to simulation</Button></Empty>;
  return <Sim />;
}

function Sim() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [params] = useSearchParams();
  const [person, setPerson] = useState<string>();
  const [mediaId, setMedia] = useState(params.get("media") ?? "");
  const [comment, setComment] = useState("");
  const [dm, setDm] = useState("");
  const [story, setStory] = useState(false);
  const [adding, setAdding] = useState(false);
  const key = ["sim", person ?? ""];
  const q = useQuery({ queryKey: key, queryFn: () => api<State>(`/sim/state${person ? `?igsid=${person}` : ""}`), refetchInterval: 4000 });
  const act = useMutation({
    mutationFn: (a: Act) => api<{ note: string | null; state: State }>("/sim/action", { body: { igsid: q.data?.current, ...a } }),
    onSuccess: (r, a) => {
      if (a.type === "add_person" || a.type === "reset") setPerson(a.type === "reset" ? undefined : r.state.current);
      qc.setQueryData(["sim", a.type === "reset" ? "" : a.type === "add_person" ? r.state.current : person ?? ""], r.state);
      if (r.note) toast.info(r.note);
      for (const k of ["analytics", "automations", "notifications", "accounts"]) void qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e) => { toast.error(e.message); void qc.invalidateQueries({ queryKey: ["sim"] }); },
  });
  if (q.error) return <ErrorState error={q.error} retry={q.refetch} />;
  if (!q.data) return <SkeletonRows className="h-40" rows={3} />;
  const s = q.data, busy = act.isPending;
  const who = s.people.find((p) => p.igsid === s.current);
  const reel = s.media.find((m) => m.id === mediaId) ?? s.media[0];
  const run = s.executions[0];
  const send = (a: Act) => !busy && act.mutate(a);
  const say = (text: string) => { if (text.trim()) { send({ type: story ? "story" : "message", text }); setDm(""); } };
  const post = (text: string) => { if (text.trim() && reel) { send({ type: "comment", media_id: reel.id, text }); setComment(""); } };

  return (
    <>
      <PageHeader title="Simulator" description="Play the person on the other side. The production engine answers, and a pretend Instagram receives it."><Button onClick={async () => { if (await confirm({ title: "Reset the simulation?", body: "Deletes every simulated automation, person, message and statistic. Live data is not touched.", confirm: "Reset simulation", danger: true })) send({ type: "reset" }); }}><RotateCcw />Reset</Button></PageHeader>
      {s.account.status !== "connected" && <div className="mb-5"><Notice tone="bad" title="The simulated token has expired" action={<Button size="sm" onClick={() => send({ type: "reconnect" })}>Reconnect</Button>}>Automations are on hold, as they would be in live mode.</Notice></div>}
      <div className="grid gap-5 lg:grid-cols-[17rem_minmax(0,1fr)] xl:grid-cols-[18rem_minmax(0,1fr)_19rem]">
        <div className="space-y-5">
          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">Person</h2><Button size="sm" variant="ghost" onClick={() => setAdding(true)}><UserPlus />Add</Button></div>
            <ul className="space-y-1">{s.people.map((p) => <li key={p.igsid}><button type="button" aria-pressed={p.igsid === s.current} onClick={() => setPerson(p.igsid)} className={cn("flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm", p.igsid === s.current ? "bg-raised font-medium" : "text-muted hover:bg-raised/60")}><span className="min-w-0 flex-1 truncate">{p.username}</span><span className="text-xs font-normal text-faint">{p.follows ? "Follows" : "Not following"}</span></button></li>)}</ul>
            {who && <div className="mt-4 border-t border-line pt-4"><Switch label="Follows the account" hint="Instagram's real answer, whatever the person claims." checked={who.follows} disabled={busy} onChange={(follows) => send({ type: "follow", follows })} />
              <Button size="sm" variant="ghost" className="mt-3 w-full" onClick={() => send({ type: "clear_person" })}>Clear this person's history</Button></div>}
          </Card>
          <Card className="p-4">
            <h2 className="mb-3 font-semibold">What happened</h2>
            <dl className="space-y-2.5 text-sm">
              <Row label="Conversation">{run ? <Status value={run.status} /> : "Not started"}</Row><Row label="Follow check"><Status value={run?.follow_status ?? "UNKNOWN"} /></Row><Row label="Resource">{run?.resource_sent_at ? <Badge tone="ok">Delivered</Badge> : "Locked"}</Row>
              <Row label="Simulated time">{clock(s.now)}</Row>
            </dl>
            {run?.status_reason && <p className="mt-3 text-sm text-warn">{run.status_reason}</p>}
            {s.pending_jobs.length > 0 && <ul className="mt-3 space-y-1.5 border-t border-line pt-3 text-sm text-muted">{s.pending_jobs.slice(0, 4).map((j) => <li key={j.id}>{JOBS[j.kind]} at {clock(j.run_at)}{j.last_error && <span className="block truncate text-xs text-faint">{j.last_error}</span>}</li>)}</ul>}
            {s.contact && <Button asChild size="sm" variant="ghost" className="mt-3 w-full"><Link to={`/contacts?open=${s.contact.id}`}>Open contact</Link></Button>}
          </Card>
        </div>

        <div className="grid min-w-0 content-start gap-5 md:grid-cols-2">
          <Card className="flex flex-col overflow-hidden" aria-label="Reel">
            <div className="flex items-center gap-2 border-b border-line p-3"><Select aria-label="Reel" value={reel?.id ?? ""} onChange={setMedia} options={s.media.map((m) => ({ value: m.id, label: m.caption || "Untitled post" }))} /></div>
            <Thumb src={reel?.thumbnail_url} label="Selected Reel" className="h-56 w-full" />
            <div className="flex gap-4 px-4 pt-3 text-muted"><Heart className="size-5" aria-hidden /><MessageCircle className="size-5" aria-hidden /></div>
            <ul aria-label="Comments" className="max-h-64 min-h-28 flex-1 space-y-3 overflow-y-auto p-4 text-sm">{s.comments.filter((c) => c.media_id === reel?.id).map((c) => (
              <li key={c.id} className="space-y-1.5"><p><span className="font-semibold">{who?.username}</span> {c.text}</p><p className="flex flex-wrap items-center gap-2 text-xs text-faint">{clock(c.created_at)}<Status value={c.outcome} />{c.outcome !== "started" && c.detail}</p>{c.public_reply && <p data-testid="public-reply" className="ml-4 border-l border-line-strong pl-3"><span className="font-semibold">{s.account.username}</span> {c.public_reply}</p>}</li>))}
              {!s.comments.some((c) => c.media_id === reel?.id) && <li className="text-muted">No comments by {who?.username} yet.</li>}</ul>
            <div className="space-y-2 border-t border-line p-3">
              <div className="flex flex-wrap gap-1.5"><Quick onClick={() => post("PROMPT")}>PROMPT</Quick><Quick onClick={() => post("Nice video")}>Nice video</Quick></div>
              <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); post(comment); }}><Input aria-label="Comment" placeholder={`Comment as ${who?.username ?? "person"}`} value={comment} onChange={(e) => setComment(e.target.value)} /><Button type="submit" variant="primary" size="icon" aria-label="Post comment" disabled={busy || !comment.trim()}><Send /></Button></form></div>
          </Card>
          <Card className="flex flex-col overflow-hidden" aria-label="Direct messages">
            <div className="flex items-center gap-2.5 border-b border-line px-4 py-3.5"><span className="grid size-8 place-items-center rounded-full bg-raised text-sm font-semibold text-gold-ink">{s.account.username[0]?.toUpperCase()}</span><div><p className="text-sm font-semibold leading-tight">{s.account.username}</p><p className="text-xs text-faint">Seen from {who?.username}'s phone</p></div></div>
            <div data-testid="thread" className="h-[25.5rem] flex-1 space-y-3 overflow-y-auto p-4">
              <Thread messages={s.messages} onTap={(b) => send({ type: "tap", text: b.title, payload: b.payload ?? "" })}>{!s.messages.length && <p className="pt-8 text-center text-sm text-muted">No messages yet. Post a comment with a keyword.</p>}{busy && <p role="status" className="text-xs text-faint">Working…</p>}</Thread>
            </div>
            <div className="space-y-2 border-t border-line p-3">
              <div className="flex flex-wrap items-center gap-1.5">{["GET", "I followed you", "STOP"].map((t) => <Quick key={t} onClick={() => say(t)}>{t}</Quick>)}<label className="ml-auto flex items-center gap-1.5 text-xs text-muted"><input type="checkbox" checked={story} onChange={(e) => setStory(e.target.checked)} className="accent-[var(--gold)]" />As a story reply</label></div>
              <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); say(dm); }}><Input aria-label="Message" placeholder="Message" value={dm} onChange={(e) => setDm(e.target.value)} /><Button type="submit" variant="primary" size="icon" aria-label="Send message" disabled={busy || !dm.trim()}><Send /></Button></form></div>
          </Card>
        </div>

        <Card className="h-fit space-y-5 p-4 lg:col-span-2 xl:col-span-1">
          <div><h2 className="font-semibold">Make something go wrong</h2><p className="mb-3 text-sm text-muted">Applies to the next calls, then clears itself. An expired token stays until you reconnect.</p>
            <Select aria-label="Problem" value={s.fault.name} onChange={(fault) => send({ type: "fault", fault })} options={FAULTS} /></div>
          <div><h3 className="mb-2 text-sm font-semibold">Move time forward</h3><div className="grid grid-cols-3 gap-2">{[["1 min", 60], ["1 hour", 3600], ["25 hours", 90000]].map(([l, n]) => <Button key={l} size="sm" className="px-1" onClick={() => send({ type: "clock", seconds: n as number })}>{l}</Button>)}</div><p className="mt-2 text-xs text-faint">After 24 hours without an answer, Instagram blocks normal messages.</p></div>
          <div className="space-y-2"><h3 className="text-sm font-semibold">Stress it</h3>
            <Button size="sm" className="w-full justify-start" onClick={() => send({ type: "duplicate" })}><RotateCcw />Deliver the last webhook again</Button><Button size="sm" className="w-full justify-start" onClick={() => send({ type: "crowd", media_id: reel?.id, text: comment || "PROMPT" })}><Users />Five people comment at once</Button>
            <Button size="sm" className="w-full justify-start" onClick={() => send({ type: "restart" })}><Server />Restart the server</Button><Button size="sm" className="w-full justify-start" onClick={() => send({ type: "tick" })}><Play />Run waiting jobs</Button></div>
          {s.manual.length > 0 && <div className="space-y-2"><h3 className="text-sm font-semibold">Start by hand</h3>{s.manual.map((m) => <Button key={m.id} size="sm" className="w-full justify-start" onClick={() => send({ type: "manual", payload: m.id })}><Play /><span className="truncate">{m.name}</span></Button>)}</div>}
          {s.clock_offset > 0 && <p className="text-xs text-faint">The simulated clock is {plural(Math.round(s.clock_offset / 60), "minute")} ahead: {when(s.now)}.</p>}
        </Card>
      </div>
      <AddPerson open={adding} onOpenChange={setAdding} onAdd={(text, follows) => { send({ type: "add_person", text, follows }); setAdding(false); }} />
    </>
  );
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => <div className="flex items-center justify-between gap-3"><dt className="text-muted">{label}</dt><dd>{children}</dd></div>;
const Quick = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => <button type="button" onClick={onClick} className="h-8 rounded-full border border-line-strong px-3 text-xs font-medium hover:bg-raised">{children}</button>;

function AddPerson({ open, onOpenChange, onAdd }: { open: boolean; onOpenChange: (o: boolean) => void; onAdd: (name: string, follows: boolean) => void }) {
  const [name, setName] = useState("");
  const [follows, setFollows] = useState(false);
  return <Dialog open={open} onOpenChange={onOpenChange} title="Add a person"><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { onAdd(name.trim(), follows); setName(""); } }}><Input aria-label="Username" placeholder="Username" value={name} maxLength={60} onChange={(e) => setName(e.target.value.replace(/\s/g, "_"))} /><Switch label="Already follows the account" checked={follows} onChange={setFollows} /><div className="flex justify-end"><Button type="submit" variant="primary" disabled={!name.trim()}><Plus />Add person</Button></div></form></Dialog>;
}
