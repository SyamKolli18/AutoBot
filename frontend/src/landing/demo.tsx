import { AnimatePresence, motion } from "framer-motion";
import { Check, MessageCircle, RotateCcw, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { LockDial } from "@/components/lock-dial";
import { Phone } from "@/components/phone";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/display";
import { cn } from "@/lib/utils";
import { answered, asking, comment, start, type Answer, type Demo as State } from "./demo-engine";

const STEPS = ["Comment arrives", "Keyword matches", "DM with a button", "Instagram is asked", "Follow confirmed", "Resource delivered"];

export function Demo() {
  const [d, setD] = useState<State>(start);
  const [answer, setAnswer] = useState<Answer>("NOT_FOLLOWING");
  const [text, setText] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const thread = useRef<HTMLDivElement>(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => { thread.current?.scrollTo({ top: thread.current.scrollHeight, behavior: "smooth" }); }, [d.lines.length, d.lock]);
  const busy = d.lock === "checking";
  const post = (t: string) => { if (t.trim()) { setD((x) => comment(x, t.trim())); setText(""); } };
  const check = (label: string) => { setD((x) => asking(x, label)); timer.current = setTimeout(() => setD((x) => answered(x, answerRef.current)), 1300); };
  const answerRef = useRef(answer);
  answerRef.current = answer;
  const last = d.lines.at(-1)?.id;
  const reached = d.delivered ? 5 : d.step;

  return (
    <div className="grid items-start gap-8 *:min-w-0 lg:grid-cols-[minmax(0,1fr)_19.5rem_minmax(0,1fr)] lg:gap-10">
      <div className="space-y-6">
        <div className="rounded-2xl border border-line bg-card p-5 shadow-card">
          <h3 className="flex items-center gap-2 font-medium"><MessageCircle className="size-4 text-gold-ink" aria-hidden />1. Comment on the Reel</h3>
          <ul aria-label="Demo comments" className="my-4 min-h-16 space-y-2 text-sm">{d.comments.slice(-3).map((c) => <li key={c.id} className="flex items-center justify-between gap-3"><span className="min-w-0 truncate"><span className="font-medium">you</span> {c.text}</span><span className={cn("shrink-0 text-xs", c.matched ? "text-ok" : "text-faint")}>{c.matched ? "Matched" : "No match"}</span></li>)}{!d.comments.length && <li className="text-muted">Try the keyword PROMPT, or anything else.</li>}</ul>
          <div className="mb-2 flex flex-wrap gap-2">{["PROMPT", "Nice video!"].map((t) => <button key={t} type="button" onClick={() => post(t)} className="h-9 rounded-full border border-line-strong px-3.5 text-sm font-medium transition-colors hover:border-gold hover:bg-raised">{t}</button>)}</div>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); post(text); }}><input aria-label="Your comment" value={text} maxLength={80} onChange={(e) => setText(e.target.value)} placeholder="Write a comment" className="h-10 min-w-0 flex-1 rounded-[10px] border border-line-strong bg-bg px-3 text-sm" /><Button type="submit" size="icon" aria-label="Post the demo comment" disabled={!text.trim()}><Send /></Button></form>
        </div>
        <div className="rounded-2xl border border-line bg-card p-5 shadow-card">
          <h3 className="font-medium">2. Decide what Instagram answers</h3>
          <p className="mb-4 mt-1 text-sm text-muted">Switch it, then tap the button in the chat.</p>
          <Segmented label="Instagram's answer" value={answer} onChange={setAnswer} options={[{ value: "NOT_FOLLOWING", label: "Not following" }, { value: "FOLLOWING", label: "Following" }, { value: "UNKNOWN", label: "No answer" }]} />
        </div>
      </div>

      <Phone label="Demo conversation" className="mx-auto h-[36rem] w-[18.5rem]">
        <p className="border-b border-line pb-3 text-center text-sm font-medium">your.studio<span className="block text-xs font-normal text-faint">Demo in this browser</span></p>
        <div ref={thread} role="log" aria-label="Demo messages" className="flex-1 space-y-2.5 overflow-y-auto p-3.5 text-[0.84rem]">
          {!d.lines.length && <p className="px-4 pt-24 text-center text-muted">Comment PROMPT and the conversation starts here.</p>}
          <AnimatePresence initial={false}>{d.lines.map((l) => (
            <motion.div key={l.id} initial={{ opacity: 0, y: 12, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: "spring", stiffness: 380, damping: 30 }} className={cn("flex", l.from === "person" && "justify-end")}>
              <div className={cn("max-w-[86%] overflow-hidden rounded-2xl", l.from === "person" ? "rounded-br-md bg-bubble text-[#150d06]" : "rounded-bl-md bg-raised")}><p className="px-3.5 py-2.5">{l.text}</p>
                {l.buttons?.map((b) => <button key={b.title} type="button" disabled={l.id !== last || busy || b.act === "open"} onClick={() => { if (b.act === "follow") setAnswer("FOLLOWING"); else check(b.title); }} className="block w-full border-t border-line-strong px-3 py-2.5 font-medium text-gold-ink transition-colors enabled:hover:bg-hover disabled:text-muted">{b.title}</button>)}</div>
            </motion.div>))}</AnimatePresence>
          {busy && <div className="typing flex w-fit gap-1.5 rounded-2xl rounded-bl-md bg-raised px-4 py-3.5" role="status"><span className="sr-only">Checking the follow</span><i /><i /><i /></div>}
        </div>
      </Phone>

      <div className="space-y-6">
        <div className="flex items-center gap-5"><LockDial state={d.lock} className="size-24" /><p aria-live="polite" className="text-[0.95rem]">{d.note}</p></div>
        <ol className="space-y-0.5">{STEPS.map((s, i) => {
          const done = reached > i || (i === 5 && d.delivered), now = !done && reached === i;
          return <li key={s} className={cn("flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors", now ? "bg-raised text-text" : done ? "text-text" : "text-faint")}><span className={cn("grid size-5 place-items-center rounded-full border transition-colors", done ? "border-ok bg-ok text-[#04130d]" : now ? "border-gold" : "border-line-strong")}>{done && <Check className="size-3" strokeWidth={3} aria-label="Done" />}</span>{s}</li>;
        })}</ol>
        <Button size="sm" variant="ghost" onClick={() => { clearTimeout(timer.current); setD(start); setAnswer("NOT_FOLLOWING"); }}><RotateCcw />Start over</Button>
      </div>
    </div>
  );
}
