import { animate } from "framer-motion";
import { useEffect, useRef } from "react";
import { useCalm } from "@/lib/prefs";
import { num } from "@/lib/utils";

/** Counts to a new value, so a change is noticed. Screen readers only get the final number. */
export function Count({ value, format = num }: { value: number | null | undefined; format?: (n: number) => string }) {
  const el = useRef<HTMLSpanElement>(null);
  const from = useRef(0);
  const calm = useCalm();
  useEffect(() => {
    if (value == null || !el.current) return;
    const start = from.current;
    from.current = value;
    if (calm || start === value) { el.current.textContent = format(value); return; }
    const a = animate(start, value, { duration: 0.7, ease: [0.2, 0.8, 0.2, 1], onUpdate: (v) => { if (el.current) el.current.textContent = format(Math.round(v)); } });
    return () => a.stop();
  }, [value, calm, format]);
  if (value == null) return <>–</>;
  return <><span className="sr-only">{format(value)}</span><span ref={el} aria-hidden className="tabular-nums">{format(value)}</span></>;
}
