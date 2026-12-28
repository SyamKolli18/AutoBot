import { ChevronLeft, ChevronRight, CircleAlert, CircleCheck, CircleDashed, CirclePause, CircleX, LoaderCircle, RefreshCw, TriangleAlert } from "lucide-react";
import { motion } from "framer-motion";
import { useId, type ComponentProps, type ReactNode } from "react";
import { cn, num } from "@/lib/utils";
import { Button } from "./button";

export const Card = ({ className, ...p }: ComponentProps<"section">) => <section className={cn("rounded-2xl border border-line bg-card shadow-card", className)} {...p} />;

export function PageHeader({ title, description, children }: { title: string; description?: ReactNode; children?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="min-w-0">
        <h1 className="text-[1.6rem] font-semibold leading-tight tracking-[-0.025em] sm:text-[1.85rem]">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-pretty text-muted">{description}</p>}
      </div>
      {children && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{children}</div>}
    </header>
  );
}

type Tone = "ok" | "bad" | "warn" | "info" | "neutral" | "gold";
const tones: Record<Tone, string> = {
  ok: "border-ok/35 text-ok", bad: "border-bad/40 text-bad-ink", warn: "border-warn/40 text-warn", info: "border-info/40 text-info", neutral: "border-line-strong text-muted", gold: "border-gold/45 text-gold-ink",
};
export const Badge = ({ tone = "neutral", icon, children, className }: { tone?: Tone; icon?: ReactNode; children: ReactNode; className?: string }) => (
  <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium [&_svg]:size-3.5", tones[tone], className)}>{icon}{children}</span>
);

const STATUS: Record<string, [Tone, string, ReactNode]> = {
  active: ["ok", "Active", <CircleCheck />], connected: ["ok", "Connected", <CircleCheck />], completed: ["ok", "Completed", <CircleCheck />], sent: ["ok", "Sent", <CircleCheck />], processed: ["ok", "Processed", <CircleCheck />],
  started: ["ok", "Started", <CircleCheck />], paused: ["warn", "Paused", <CirclePause />], draft: ["neutral", "Draft", <CircleDashed />], waiting: ["info", "Waiting", <CircleDashed />], running: ["info", "Running", <LoaderCircle />],
  pending: ["info", "Pending", <CircleDashed />], sending: ["info", "Sending", <LoaderCircle />], stopped: ["neutral", "Stopped", <CirclePause />], failed: ["bad", "Failed", <CircleX />], blocked: ["bad", "Blocked", <CircleX />],
  review: ["warn", "Needs review", <TriangleAlert />], ambiguous: ["warn", "Not confirmed", <TriangleAlert />], needs_reconnect: ["bad", "Reconnect needed", <CircleX />], restricted: ["bad", "Restricted", <CircleX />], disconnected: ["neutral", "Disconnected", <CircleX />],
  ignored: ["neutral", "Ignored", <CircleDashed />], no_match: ["neutral", "No match", <CircleDashed />], cooldown: ["neutral", "Cooldown", <CircleDashed />], opted_out: ["warn", "Opted out", <CirclePause />], received: ["info", "Received", <CircleDashed />],
  FOLLOWING: ["ok", "Following", <CircleCheck />], NOT_FOLLOWING: ["neutral", "Not following", <CircleX />], UNKNOWN: ["neutral", "Follow unknown", <CircleDashed />],
};
export function Status({ value }: { value: string }) {
  const [tone, label, icon] = STATUS[value] ?? ["neutral", value, null];
  return <Badge tone={tone} icon={icon}>{label}</Badge>;
}

export const Skeleton = ({ className }: { className?: string }) => <div aria-hidden className={cn("skeleton rounded-xl", className)} />;
export const SkeletonRows = ({ rows = 5, className = "h-14" }: { rows?: number; className?: string }) => (
  <div role="status" aria-label="Loading" className="space-y-3">{Array.from({ length: rows }, (_, i) => <Skeleton key={i} className={className} />)}</div>
);

export function Empty({ icon, title, body, children }: { icon?: ReactNode; title: string; body: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-line bg-card px-6 py-14 text-center shadow-card">
      {icon && <div className="mb-5 grid size-14 place-items-center rounded-2xl border border-line-strong bg-raised text-gold-ink [&_svg]:size-6 [&_svg]:stroke-[1.6]">{icon}</div>}
      <h2 className="text-lg font-semibold">{title}</h2>
      <div className="mt-1 max-w-md text-muted">{body}</div>
      {children && <div className="mt-5 flex flex-wrap justify-center gap-2">{children}</div>}
    </div>
  );
}

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-bad/40 bg-bad/5 p-4 text-sm">
      <CircleAlert className="size-5 shrink-0 text-bad-ink" aria-hidden />
      <span className="min-w-0 flex-1">{error instanceof Error ? error.message : "This could not be loaded."}</span>
      {retry && <Button size="sm" onClick={retry}><RefreshCw />Try again</Button>}
    </div>
  );
}

export function Notice({ tone = "info", title, children, action }: { tone?: "info" | "warn" | "bad"; title?: string; children: ReactNode; action?: ReactNode }) {
  const c = { info: "border-info/35 text-info", warn: "border-warn/45 text-warn", bad: "border-bad/45 text-bad-ink" }[tone];
  return (
    <div className={cn("flex flex-wrap items-start gap-3 rounded-xl border bg-card p-4 text-sm", c)}>
      {tone === "info" ? <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> : <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />}
      <div className="min-w-0 flex-1 text-text">{title && <p className="font-medium">{title}</p>}<div className={title ? "text-muted" : ""}>{children}</div></div>
      {action}
    </div>
  );
}

export function Pager({ page, size, total, onPage }: { page: number; size: number; total: number; onPage: (p: number) => void }) {
  if (total <= size) return null;
  const last = Math.ceil(total / size);
  return (
    <nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-3 text-sm text-muted">
      <span>{num((page - 1) * size + 1)}–{num(Math.min(page * size, total))} of {num(total)}</span>
      <div className="flex gap-2">
        <Button size="iconSm" aria-label="Previous page" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft /></Button>
        <Button size="iconSm" aria-label="Next page" disabled={page >= last} onClick={() => onPage(page + 1)}><ChevronRight /></Button>
      </div>
    </nav>
  );
}

export function Segmented<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: { value: T; label: string }[]; label: string }) {
  const id = useId();
  return (
    <div role="group" aria-label={label} className="flex w-fit max-w-full gap-0.5 overflow-x-auto rounded-[11px] border border-line bg-card p-[3px]">
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={value === o.value} onClick={() => onChange(o.value)} className={cn("relative h-8 whitespace-nowrap rounded-lg px-3 text-sm max-[380px]:px-2 transition-colors", value === o.value ? "font-medium text-text" : "text-muted hover:text-text")}>
          {value === o.value && <motion.span layoutId={id} className="absolute inset-0 rounded-lg border border-line-strong bg-raised" transition={{ type: "spring", stiffness: 520, damping: 42 }} />}<span className="relative">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

export function Thumb({ src, label, className }: { src?: string | null; label: string; className?: string }) {
  return src ? <img src={src} alt={label} loading="lazy" referrerPolicy="no-referrer" className={cn("bg-raised object-cover", className)} /> : <div role="img" aria-label={label} className={cn("grid place-items-center bg-raised text-xs text-faint", className)}>No image</div>;
}
