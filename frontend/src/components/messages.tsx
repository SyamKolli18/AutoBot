import { motion } from "framer-motion";
import { useEffect, useRef, type ReactNode } from "react";
import type { Message } from "@/lib/types";
import { clock, cn } from "@/lib/utils";
import { Status } from "./ui/display";

/** A chat thread. In the simulator the buttons can be tapped. */
export function Thread({ messages, onTap, mine = "in", children, working }: { messages: Message[]; mine?: "in" | "out"; onTap?: (b: Message["buttons"][number]) => void; children?: ReactNode; working?: boolean }) {
  const end = useRef<HTMLDivElement>(null);
  const last = messages.at(-1)?.id;
  useEffect(() => { const box = end.current?.parentElement; if (box) box.scrollTop = box.scrollHeight; }, [last, messages.length, working]);
  // Only messages that arrive while the thread is open move in. History is simply there.
  const known = useRef<Set<string>>(null);
  known.current ??= new Set(messages.map((m) => m.id));
  return (
    <>
      {messages.map((m) => {
        const right = m.direction === mine;
        return (
          <motion.div key={m.id} data-message={m.direction} initial={known.current!.has(m.id) ? false : { opacity: 0, y: 14, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: "spring", stiffness: 380, damping: 30 }} style={{ transformOrigin: right ? "100% 100%" : "0% 100%" }} className={cn("flex flex-col", right ? "items-end" : "items-start")}>
            <div className={cn("max-w-[82%] overflow-hidden rounded-2xl text-sm", right ? "rounded-br-md bg-bubble text-[#150d06]" : "rounded-bl-md bg-raised")}>
              <p className="whitespace-pre-wrap break-words px-3.5 py-2.5">{m.text}</p>
              {m.buttons.map((b, i) => {
                const style = cn("block w-full border-t px-3.5 py-2.5 text-center font-medium", right ? "border-black/20" : "border-line-strong text-gold-ink");
                if (onTap && b.type !== "web_url") return <button key={i} type="button" onClick={() => onTap(b)} className={cn(style, "transition-colors hover:bg-hover")}>{b.title}</button>;
                if (b.url) return <a key={i} href={b.url} target="_blank" rel="noreferrer noopener" className={cn(style, "transition-colors hover:bg-hover")}>{b.title} ↗</a>;
                return <p key={i} className={style}>{b.title}</p>;
              })}
            </div>
            <span className="mt-1 flex items-center gap-2 px-1 text-xs text-faint">{clock(m.created_at)}{m.source === "manual" && ", sent by you"}{!["sent", "received", "accepted"].includes(m.status) && <Status value={m.status} />}</span>
          </motion.div>
        );
      })}
      {working && <div role="status" className="typing flex w-fit gap-1.5 rounded-2xl rounded-bl-md bg-raised px-4 py-3.5"><span className="sr-only">Working…</span><i /><i /><i /></div>}
      {children}
      <div ref={end} />
    </>
  );
}
