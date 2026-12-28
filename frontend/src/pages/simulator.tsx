import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AnimatePresence, motion } from "framer-motion";
import { Heart, MessageCircle, Play, Plus, RotateCcw, Send, Server, Square, UserPlus, Users } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { LockDial, type LockState } from "@/components/lock-dial";
import { Thread } from "@/components/messages";
import { Phone } from "@/components/phone";
import { Button } from "@/components/ui/button";
import { Badge, Card, Empty, ErrorState, Notice, PageHeader, SkeletonRows, Status, Thumb } from "@/components/ui/display";
import { Input, Select, Switch } from "@/components/ui/form";
import { Dialog, useConfirm } from "@/components/ui/overlay";
import { Avatar } from "@/features/preview";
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
  const total = q.data?.messages.length ?? 0;
  const [replay, setReplay] = useState<number | null>(null); // how many recorded messages the replay has shown so far
  useEffect(() => { setReplay(null); }, [person]);
  useEffect(() => {
    if (replay === null) return;
    const t = setTimeout(() => setReplay(replay >= total ? null : replay + 1), replay >= total ? 900 : replay === 0 ? 500 : 1150);
    return () => clearTimeout(t);
  }, [replay, total]);
  if (q.error) return <ErrorState error={q.error} retry={q.refetch} />;
  if (!q.data) return <SkeletonRows className="h-40" rows={3} />;
  const s = q.data, busy = act.isPending;
  const who = s.people.find((p) => p.igsid === s.current);
  const reel = s.media.find((m) => m.id === mediaId) ?? s.media[0];
  const run = s.executions[0];
  const shown = replay === null ? s.messages : s.messages.slice(0, replay);
  const send = (a: Act) => !busy && act.mutate(a);
  const say = (text: string) => { if (text.trim()) { send({ type: story ? "story" : "message", text }); setDm(""); } };
  const post = (text: string) => { if (text.trim() && reel) { send({ type: "comment", media_id: reel.id, text }); setComment(""); } };

  return (
    <>
      <PageHeader title="Simulator" description="Play the person on the other side. The production engine answers, and a pretend Instagram receives it."><Button disabled={!s.messages.length} onClick={() => setReplay(replay === null ? 0 : null)}>{replay === null ? <Play /> : <Square />}{replay === null ? "Replay" : "Stop replay"}</Button><Button onClick={async () => { if (await confirm({ title: "Reset the simulation?", body: "Deletes every simulated automation, person, message and statistic. Live data is not touched.", confirm: "Reset simulation", danger: true })) send({ type: "reset" }); }}><RotateCcw />Reset</Button></PageHeader>
      {s.account.status !== "connected" && <div className="mb-5"><Notice tone="bad" title="The simulated token has expired" action={<Button size="sm" onClick={() => send({ type: "reconnect" })}>Reconnect</Button>}>Automations are on hold, as they would be in live mode.</Notice></div>}
      <Journey s={s} run={run} busy={busy} />
      <div className="grid gap-5 *:min-w-0 lg:grid-cols-[17rem_minmax(0,1fr)] 2xl:grid-cols-[17rem_minmax(0,1fr)_18rem]">
        <div className="space-y-5">
          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between"><h2 className="font-semibold">Person</h2><Button size="sm" variant="ghost" onClick={() => setAdding(true)}><UserPlus />Add</Button></div>
            <ul className="-mr-2 max-h-44 space-y-1 lg:max-h-72 overflow-y-auto pr-2">{s.people.map((p) => <li key={p.igsid}><button type="button" aria-pressed={p.igsid === s.current} onClick={() => setPerson(p.igsid)} className={cn("flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm", p.igsid === s.current ? "bg-raised font-medium" : "text-muted hover:bg-raised/60")}><Avatar name={p.username} /><span className="min-w-0 flex-1 truncate">{p.username}</span><span className="text-xs font-normal text-faint">{p.follows ? "Follows" : "Not following"}</span></button></li>)}</ul>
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

        <div className="grid min-w-0 grid-cols-1 content-start justify-items-center gap-x-6 max-sm:px-2 gap-y-8 md:grid-cols-2">
          <Phone label="Reel" steady turn={7} className="h-[41rem] w-full max-w-[21.5rem]">
            <div className="flex items-center gap-2 border-b border-line px-3 pb-3"><Select aria-label="Reel" value={reel?.id ?? ""} onChange={setMedia} options={s.media.map((m) => ({ value: m.id, label: m.caption || "Untitled post" }))} /></div>
            <Thumb src={reel?.thumbnail_url} label="Selected Reel" className="h-44 w-full shrink-0" />
            <div className="flex gap-4 px-4 pt-3 text-muted"><Heart className="size-5" aria-hidden /><MessageCircle className="size-5" aria-hidden /></div>
            <ul aria-label="Comments" className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 text-sm"><AnimatePresence initial={false}>{s.comments.filter((c) => c.media_id === reel?.id).map((c) => (
              <motion.li key={c.id} layout="position" initial={{ opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.3, ease: [0.2, 0.8, 0.2, 1] }} className="space-y-1.5"><p className="break-words"><span className="font-semibold">{who?.username}</span> {c.text}</p><p className="flex flex-wrap items-center gap-2 text-xs text-faint">{clock(c.created_at)}<Status value={c.outcome} />{c.outcome !== "started" && c.detail}</p>{c.public_reply && <p data-testid="public-reply" className="ml-4 border-l border-line-strong pl-3"><span className="font-semibold">{s.account.username}</span> {c.public_reply}</p>}</motion.li>))}</AnimatePresence>
              {!s.comments.some((c) => c.media_id === reel?.id) && <li className="text-muted">No comments by {who?.username} yet.</li>}</ul>
            <div className="space-y-2 border-t border-line p-3">
              <div className="flex flex-wrap gap-1.5"><Quick onClick={() => post("PROMPT")}>PROMPT</Quick><Quick onClick={() => post("Nice video")}>Nice video</Quick></div>
              <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); post(comment); }}><Input aria-label="Comment" placeholder={`Comment as ${who?.username ?? "person"}`} value={comment} onChange={(e) => setComment(e.target.value)} /><Button type="submit" variant="primary" size="icon" aria-label="Post comment" disabled={busy || !comment.trim()}><Send /></Button></form></div>
          </Phone>
          <Phone label="Direct messages" steady turn={-7} className="h-[41rem] w-full max-w-[21.5rem]">
            <div className="flex items-center gap-2.5 border-b border-line px-4 pb-3"><Avatar name={s.account.username} className="size-8 text-sm" /><div className="min-w-0"><p className="truncate text-sm font-semibold leading-tight">{s.account.username}</p><p className="truncate text-xs text-faint">{replay === null ? `Seen from ${who?.username}'s phone` : "Replay of what happened"}</p></div></div>
            <div data-testid="thread" className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
              <Thread key={`${s.current}${replay !== null}`} messages={shown} working={busy || (replay !== null && s.messages[replay]?.direction === "out")} onTap={replay === null ? (b) => send({ type: "tap", text: b.title, payload: b.payload ?? "" }) : undefined}>{!s.messages.length && <p className="px-4 pt-16 text-center text-sm text-muted">No messages yet. Post a comment with a keyword.</p>}</Thread>
            </div>
            <div className="space-y-2 border-t border-line p-3">
              <div className="flex flex-wrap items-center gap-1.5">{["GET", "I followed you", "STOP"].map((t) => <Quick key={t} onClick={() => say(t)}>{t}</Quick>)}<label className="flex items-center gap-1.5 text-xs text-muted"><input type="checkbox" checked={story} onChange={(e) => setStory(e.target.checked)} className="accent-[var(--gold)]" />As a story reply</label></div>
              <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); say(dm); }}><Input aria-label="Message" placeholder="Message" value={dm} onChange={(e) => setDm(e.target.value)} /><Button type="submit" variant="primary" size="icon" aria-label="Send message" disabled={busy || !dm.trim()}><Send /></Button></form></div>
          </Phone>
        </div>

        <Card className="grid h-fit gap-5 p-4 *:min-w-0 sm:grid-cols-2 lg:col-span-2 xl:grid-cols-4 2xl:col-span-1 2xl:grid-cols-1">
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

/** Where this conversation stands. Every mark comes from the engine's own records. */
function Journey({ s, run, busy }: { s: State; run?: State["executions"][number]; busy: boolean }) {
  const since = run ? s.messages.filter((m) => m.created_at >= run.created_at) : [];
  const answered = since.some((m) => m.direction === "in"), follows = run?.follow_status === "FOLLOWING", delivered = !!run?.resource_sent_at;
  const checking = busy && answered && !delivered; // waiting jobs can belong to someone else, so they say nothing here
  const lock: LockState = delivered || follows ? "open" : checking ? "checking" : run && answered && run.follow_status === "UNKNOWN" ? "unknown" : "locked";
  const steps: [string, boolean][] = [["Conversation started", !!run], ["First DM sent", since.some((m) => m.direction === "out")], ["Person answered", answered], ["Follow confirmed", follows], ["Resource sent", delivered]];
  const text = !run ? "Waiting for a comment or message with a keyword." : delivered ? (follows ? "Instagram confirmed the follow and the resource was sent." : "The resource was sent. This flow did not need a confirmed follow.") : { open: "Instagram confirmed the follow.", checking: "Asking the pretend Instagram.", unknown: "No confirmed answer about the follow, so the resource stays locked.", locked: run.follow_status === "NOT_FOLLOWING" ? "Instagram says this person does not follow the account." : "The resource is locked." }[lock];
  return (
    <Card className="mb-6 flex flex-wrap items-center gap-x-6 gap-y-3 p-4 sm:px-5">
      <LockDial state={lock} className="size-14" /><p className="min-w-0 flex-1 basis-56 text-sm" aria-live="polite">{text}</p>
      <ol className="flex w-full gap-1.5 lg:w-auto lg:flex-1 lg:basis-[30rem]">{steps.map(([label, done]) => <li key={label} className="flex-1"><span className="block h-1 overflow-hidden rounded-full bg-raised"><motion.span className="block h-full rounded-full bg-gold" initial={false} animate={{ width: done ? "100%" : "0%" }} transition={{ duration: 0.5, ease: [0.2, 0.8, 0.2, 1] }} /></span><span className={cn("mt-1.5 block text-xs leading-tight", done ? "text-text" : "text-faint")}>{label}<span className="sr-only">{done ? ", done" : ", not yet"}</span></span></li>)}</ol>
    </Card>
  );
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => <div className="flex items-center justify-between gap-3"><dt className="text-muted">{label}</dt><dd>{children}</dd></div>;
const Quick = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => <button type="button" onClick={onClick} className="h-8 rounded-full border border-line-strong px-3 text-xs font-medium transition-colors hover:border-gold hover:bg-raised">{children}</button>;

function AddPerson({ open, onOpenChange, onAdd }: { open: boolean; onOpenChange: (o: boolean) => void; onAdd: (name: string, follows: boolean) => void }) {
  const [name, setName] = useState("");
  const [follows, setFollows] = useState(false);
  return <Dialog open={open} onOpenChange={onOpenChange} title="Add a person"><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { onAdd(name.trim(), follows); setName(""); } }}><Input aria-label="Username" placeholder="Username" value={name} maxLength={60} onChange={(e) => setName(e.target.value.replace(/\s/g, "_"))} /><Switch label="Already follows the account" checked={follows} onChange={setFollows} /><div className="flex justify-end"><Button type="submit" variant="primary" disabled={!name.trim()}><Plus />Add person</Button></div></form></Dialog>;
}
