import { motion } from "framer-motion";
import { cn } from "@/lib/utils";

export type LockState = "locked" | "checking" | "open" | "unknown";
const TURN: Record<LockState, number[]> = { locked: [150, -115], checking: [510, -475], unknown: [235, -60], open: [0, 0] };

/** The follow check as an object: the gaps of both rings only line up after a confirmed follow. */
export function LockDial({ state, className = "size-24" }: { state: LockState; className?: string }) {
  const color = { locked: "var(--copper)", checking: "var(--gold)", unknown: "var(--warn)", open: "var(--ok)" }[state];
  const ring = (d: string, w: number, i: number) => (
    <motion.g initial={false} animate={{ rotate: TURN[state][i] }} transition={state === "checking" ? { duration: 1.1, ease: "easeInOut" } : { type: "spring", stiffness: 70, damping: 15 }} style={{ transformBox: "view-box", transformOrigin: "50% 50%" }}>
      <path d={d} fill="none" stroke={color} strokeWidth={w} strokeLinecap="round" style={{ transition: "stroke 250ms" }} />
    </motion.g>);
  return (
    <svg viewBox="0 0 100 100" className={cn("shrink-0", className)} role="img" aria-label={{ locked: "Locked", checking: "Checking", unknown: "Locked, no answer from Instagram", open: "Unlocked" }[state]}>
      <circle cx="50" cy="50" r="46" fill="var(--raised)" stroke="var(--line)" />
      {ring("M78.2 33.8A32.5 32.5 0 1 0 78.2 66.2", 6.5, 0)}{ring("M66 38.4A19.8 19.8 0 1 0 66 61.6", 5.5, 1)}
      <circle cx="50" cy="50" r="6.5" fill={color} style={{ transition: "fill 250ms" }} />
      <motion.circle cx="50" cy="50" r="3.6" fill="var(--champagne)" initial={false} animate={state === "open" ? { cx: 90, opacity: 1 } : { cx: 50, opacity: 0 }} transition={{ delay: state === "open" ? 0.35 : 0, duration: 0.4 }} />
    </svg>
  );
}
