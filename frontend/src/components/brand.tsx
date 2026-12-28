import { useId } from "react";
import { cn } from "@/lib/utils";

/** Two lock rings around a core. Their gaps line up, so the signal gets out. */
export function Mark({ className = "size-8" }: { className?: string }) {
  const id = useId();
  return (
    <svg viewBox="2 4 42 40" className={className} aria-hidden>
      <defs><linearGradient id={id} x1="8" y1="8" x2="38" y2="42" gradientUnits="userSpaceOnUse"><stop stopColor="#F4D58D" /><stop offset=".5" stopColor="#D4AF37" /><stop offset="1" stopColor="#B87333" /></linearGradient></defs>
      <g fill="none" stroke={`url(#${id})`} strokeLinecap="round"><path strokeWidth="4" d="M35.1 14.8A16 16 0 1 0 35.1 33.2" /><path strokeWidth="3.4" d="M28.6 18.6A8.5 8.5 0 1 0 28.6 29.4" /></g>
      <circle cx="22" cy="24" r="3.1" fill="var(--text)" /><circle cx="38.6" cy="24" r="2.7" fill="var(--gold)" />
    </svg>
  );
}
export const Wordmark = ({ className, mark = "size-8" }: { className?: string; mark?: string }) => (
  <span className={cn("inline-flex items-center gap-2.5 text-lg font-semibold tracking-tight", className)}><Mark className={mark} />AutoBot</span>
);
