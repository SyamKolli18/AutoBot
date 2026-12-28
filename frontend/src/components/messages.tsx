import { useEffect, useRef, type ReactNode } from "react";
import type { Message } from "@/lib/types";
import { clock, cn } from "@/lib/utils";
import { Status } from "./ui/display";

/** A chat thread. In the simulator the buttons can be tapped. */
export function Thread({ messages, onTap, mine = "in", children }: { messages: Message[]; mine?: "in" | "out"; onTap?: (b: Message["buttons"][number]) => void; children?: ReactNode }) {
  const end = useRef<HTMLDivElement>(null);
  const last = messages.at(-1)?.id;
  useEffect(() => { const box = end.current?.parentElement; if (box) box.scrollTop = box.scrollHeight; }, [last, messages.length]);
  return (
    <>
      {messages.map((m) => {
        const right = m.direction === mine;
        return (
          <div key={m.id} data-message={m.direction} className={cn("flex flex-col", right ? "items-end" : "items-start")}>
            <div className={cn("max-w-[82%] overflow-hidden rounded-2xl text-sm", right ? "rounded-br-md bg-copper text-[#150d06]" : "rounded-bl-md bg-raised")}>
              <p className="whitespace-pre-wrap break-words px-3.5 py-2.5">{m.text}</p>
              {m.buttons.map((b, i) => {
                const style = cn("block w-full border-t px-3.5 py-2.5 text-center font-medium", right ? "border-black/20" : "border-line-strong text-gold-ink");
                if (onTap && b.type !== "web_url") return <button key={i} type="button" onClick={() => onTap(b)} className={cn(style, "hover:bg-line")}>{b.title}</button>;
                if (b.url) return <a key={i} href={b.url} target="_blank" rel="noreferrer noopener" className={cn(style, "hover:bg-line")}>{b.title} ↗</a>;
                return <p key={i} className={style}>{b.title}</p>;
              })}
            </div>
            <span className="mt-1 flex items-center gap-2 px-1 text-xs text-faint">{clock(m.created_at)}{m.source === "manual" && ", sent by you"}{!["sent", "received", "accepted"].includes(m.status) && <Status value={m.status} />}</span>
          </div>
        );
      })}
      {children}
      <div ref={end} />
    </>
  );
}
